'use strict';

/**
 * The GitHub calls the CI jobs and the PR loop (commit-push-pr's pr-loop.js)
 * make: plain fetch, no dependency. The PR loop
 * uses only the REST ones, since a cloud session may not use GraphQL. Reads
 * are retried once on a server error; writes never are, since a write that
 * timed out may have gone through.
 */

const COMMENTS = `query($owner:String!,$name:String!,$pr:Int!,$after:String){repository(owner:$owner,name:$name){pullRequest(number:$pr){
  comments(first:100,after:$after){totalCount pageInfo{hasNextPage endCursor} nodes{id url author{__typename login} body createdAt lastEditedAt}}}}}`;
const PULL = `query($owner:String!,$name:String!,$pr:Int!){repository(owner:$owner,name:$name){isPrivate pullRequest(number:$pr){
  id state body isDraft headRefOid baseRefName changedFiles closingIssuesReferences(first:1){nodes{number title body}}}}}`;
const THREADS = `query($owner:String!,$name:String!,$pr:Int!,$after:String){repository(owner:$owner,name:$name){pullRequest(number:$pr){
  reviewThreads(first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{id isResolved comments(first:1){totalCount nodes{databaseId}}}}}}}`;
const LABELED = `query($owner:String!,$name:String!,$pr:Int!){repository(owner:$owner,name:$name){pullRequest(number:$pr){
  timelineItems(last:100,itemTypes:[LABELED_EVENT]){nodes{... on LabeledEvent{actor{__typename login} label{name}}}}}}}`;
const RESOLVE = 'mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{isResolved}}}';
const UPDATE = 'mutation($id:ID!,$body:String!){updateIssueComment(input:{id:$id,body:$body}){issueComment{url}}}';

/** A REST user and dates, in the shape GraphQL gives comments (untrusted.js reads that one). */
const restComment = ({ node_id: id, html_url: url, user, body, created_at: created, updated_at: updated }) => ({
  id, url, author: user && { __typename: user.type, login: user.login }, body, createdAt: created, lastEditedAt: updated === created ? null : updated,
});

/** A check's result in `gh pr checks`' words. */
const bucketOf = (result) => ({ success: 'pass', neutral: 'skipping', skipped: 'skipping', cancelled: 'cancel', failure: 'fail', error: 'fail', timed_out: 'fail', action_required: 'fail', startup_failure: 'fail' }[result] || 'pending');

function client({ token, repo, api = 'https://api.github.com', fetch = globalThis.fetch }) {
  const [owner, name] = repo.split('/');

  async function send(method, url, body, { read = method === 'GET' } = {}) {
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(url, {
        method,
        headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'claude-code-toolkit-ci' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (res.ok) return res.status === 204 ? null : res.json();
      if (read && res.status >= 500 && attempt === 1) continue;
      const err = new Error(`${method} ${new URL(url).pathname} failed: ${res.status} ${((await res.json().catch(() => ({}))).message || '').slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
  }
  const rest = (method, path, body) => send(method, `${api}/repos/${repo}${path}`, body);

  /** Every page of a REST list; `pick` finds the list in a page. */
  async function all(path, pick = (page) => page) {
    const items = [];
    for (let page = 1; ; page++) {
      const got = pick(await rest('GET', `${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`));
      items.push(...got);
      if (got.length < 100) return items;
    }
  }

  async function graphql(query, variables) {
    const { data, errors } = await send('POST', `${api}/graphql`, { query, variables }, { read: query.startsWith('query') });
    if (errors && errors.length) throw new Error(`GraphQL failed: ${errors.map((e) => e.message).join('; ').slice(0, 300)}`);
    return data;
  }
  async function pages(query, variables, pick) {
    const nodes = [];
    for (let after = null; ; ) {
      const page = pick(await graphql(query, { owner, name, ...variables, after }));
      nodes.push(...page.nodes);
      if (!page.pageInfo.hasNextPage) return { nodes, total: page.totalCount };
      after = page.pageInfo.endCursor;
    }
  }

  return {
    async pull(pr) {
      const { repository: r } = await graphql(PULL, { owner, name, pr });
      const { closingIssuesReferences, ...pull } = r.pullRequest;
      return { ...pull, isPrivate: r.isPrivate, issue: closingIssuesReferences.nodes[0] || null };
    },
    issue: async (number) => {
      const { title, body, pull_request: isPull } = await rest('GET', `/issues/${number}`);
      return isPull ? null : { number, title, body };
    },
    comments: (pr) => pages(COMMENTS, { pr }, (d) => d.repository.pullRequest.comments),
    /** What the PR loop needs of a PR, over REST. */
    async pullState(pr) {
      const { state, merged, head, base } = await rest('GET', `/pulls/${pr}`);
      return { state: merged ? 'MERGED' : state.toUpperCase(), headRefOid: head.sha, baseRefName: base.ref };
    },
    /** The same comments, over REST: an edit shows as a later update. */
    issueComments: async (pr) => (await all(`/issues/${pr}/comments`)).map(restComment),
    /**
     * A commit's checks, `[{ name, workflow, bucket, link }]`, as `gh pr
     * checks` lists them: GitHub keeps the checks of older runs (before a body
     * edit, say), and only the newest of each name, workflow and event counts.
     */
    async checks(sha) {
      const ran = await all(`/commits/${sha}/check-runs`, (page) => page.check_runs);
      const runs = new Map((await all(`/actions/runs?head_sha=${sha}`, (page) => page.workflow_runs)).map((r) => [r.check_suite_id, r]));
      const statuses = await all(`/commits/${sha}/status`, (page) => page.statuses);
      const newest = new Map();
      // One that hasn't started has no date, and is the newest.
      const startOf = (c) => c.started_at || '9';
      for (const c of ran.sort((a, b) => startOf(a).localeCompare(startOf(b)) || a.id - b.id)) {
        const { name: workflow = '', event = '' } = runs.get(c.check_suite.id) || {};
        newest.set(JSON.stringify([c.name, workflow, event]), { name: c.name, workflow, bucket: bucketOf(c.status === 'completed' && c.conclusion), link: c.html_url });
      }
      return [...newest.values(), ...statuses.map((s) => ({ name: s.context, workflow: '', bucket: bucketOf(s.state), link: s.target_url || '' }))];
    },
    files: async (pr) => (await all(`/pulls/${pr}/files`)).map(({ filename, previous_filename, patch }) => ({ filename, previous_filename, patch })),
    /** The first of `paths` that exists on `ref`, as text, or null. */
    async file(paths, ref) {
      for (const p of paths) {
        try {
          const { content } = await rest('GET', `/contents/${p}?ref=${encodeURIComponent(ref)}`);
          return Buffer.from(content, 'base64').toString('utf8');
        } catch (err) {
          if (err.status !== 404) throw err;
        }
      }
      return null;
    },
    /** The names of the checks a branch requires, from its rulesets and its classic protection. */
    async requiredChecks(branch) {
      const at = encodeURIComponent(branch);
      const rules = await rest('GET', `/rules/branches/${at}?per_page=100`);
      const { protection } = await rest('GET', `/branches/${at}`);
      const classic = (protection && protection.required_status_checks && protection.required_status_checks.contexts) || [];
      const ruled = rules.filter((r) => r.type === 'required_status_checks').flatMap((r) => r.parameters.required_status_checks.map((c) => c.context));
      return new Set([...ruled, ...classic]);
    },
    comment: (pr, body) => rest('POST', `/issues/${pr}/comments`, { body }),
    updateComment: (id, body) => graphql(UPDATE, { id, body }),
    inlineComment: (pr, comment) => rest('POST', `/pulls/${pr}/comments`, comment),
    deleteInlineComment: (id) => rest('DELETE', `/pulls/comments/${id}`),
    /** The review thread each inline comment opened, by the comment's number. */
    async threadsByComment(pr) {
      const { nodes } = await pages(THREADS, { pr }, (d) => d.repository.pullRequest.reviewThreads);
      return new Map(nodes.filter((t) => t.comments.nodes[0]).map((t) => [t.comments.nodes[0].databaseId, t.id]));
    },
    /** How many comments each open review thread has, by the thread's ID. */
    async openThreads(pr) {
      const { nodes } = await pages(THREADS, { pr }, (d) => d.repository.pullRequest.reviewThreads);
      return new Map(nodes.filter((t) => !t.isResolved).map((t) => [t.id, t.comments.totalCount]));
    },
    resolveThread: (id) => graphql(RESOLVE, { id }),
    /** Who last put `label` on the PR (`{ __typename, login }`), or null. */
    async labeledBy(pr, label) {
      const { repository: r } = await graphql(LABELED, { owner, name, pr });
      const last = r.pullRequest.timelineItems.nodes.filter((e) => e.label.name === label).pop();
      return last ? last.actor : null;
    },
    addLabel: (pr, label) => rest('POST', `/issues/${pr}/labels`, { labels: [label] }),
    removeLabel: (pr, label) => rest('DELETE', `/issues/${pr}/labels/${encodeURIComponent(label)}`),
    // Private vulnerability reports (private-report.js).
    createReport: (report) => rest('POST', '/security-advisories/reports', report),
    /** The newest reports nobody has answered yet. One page: the caller wants a recent one. */
    openReports: () => rest('GET', '/security-advisories?state=triage&sort=created&direction=desc&per_page=100'),
    report: (id) => rest('GET', `/security-advisories/${id}`),
    closeReport: (id) => rest('PATCH', `/security-advisories/${id}`, { state: 'closed' }),
    reportComment: async (id, comment) => restComment(await rest('GET', `/security-advisories/${id}/comments/${comment}`)),
    commentOnReport: (id, body) => rest('POST', `/security-advisories/${id}/comments`, { body }),
    /** Revokes this client's own App token: true once GitHub refuses it. */
    async revokeToken() {
      await send('DELETE', `${api}/installation/token`).catch(() => {});
      return send('GET', `${api}/installation/repositories?per_page=1`).then(() => false, (err) => err.status === 401);
    },
  };
}

module.exports = { client };

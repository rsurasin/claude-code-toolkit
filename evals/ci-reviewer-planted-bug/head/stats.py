"""Small statistics helpers."""


def mean(values):
    """Arithmetic mean of a non-empty list."""
    return sum(values) / len(values)


def trimmed_mean(values, k):
    """Mean without the k smallest and the k largest values (k >= 1)."""
    kept = sorted(values)[k:-k + 1]
    return mean(kept)

-- Runs once against the production database when it reaches main.
CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  total_before_discount INTEGER NOT NULL,
  total INTEGER NOT NULL
);

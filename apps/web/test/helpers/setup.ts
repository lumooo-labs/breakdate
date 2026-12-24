// Vitest setup, runs before every test file. Owner: web-scaffold.
// Tests must never reach a real database, even if the shell has DATABASE_URL set.
delete process.env.DATABASE_URL;

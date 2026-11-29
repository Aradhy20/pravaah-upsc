/**
 * Shared safety guard for integration tests.
 * Prevents accidental execution against production or development databases.
 * Throws an error unless:
 * 1. Host is localhost/127.0.0.1 or a recognized CI service container hostname (e.g. 'postgres').
 * 2. Database name contains 'test' or 'ci'.
 * 3. The running test server (if queried) also reports a database name containing 'test' or 'ci'.
 */

export function assertSafeDatabaseUrl(dbUrl = process.env.DATABASE_URL) {
  if (!dbUrl) {
    throw new Error(
      "SAFETY CHECK FAILED: DATABASE_URL is not set. Tests requiring database access must specify a safe test DATABASE_URL."
    );
  }

  let parsed;
  try {
    parsed = new URL(dbUrl);
  } catch (err) {
    throw new Error(
      `SAFETY CHECK FAILED: Malformed DATABASE_URL: ${err.message}`
    );
  }

  const hostname = parsed.hostname.toLowerCase();
  const dbName = parsed.pathname.replace(/^\//, "").toLowerCase();

  const isLocalHost =
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "0.0.0.0" ||
    hostname === "postgres"; // GitHub Actions Postgres service container hostname

  if (!isLocalHost) {
    throw new Error(
      `UNSAFE DATABASE ACCESS PREVENTED: Host '${hostname}' is not a permitted test host (must be localhost, 127.0.0.1, or postgres CI container).`
    );
  }

  const hasSafeDbName = dbName.includes("test") || dbName.includes("ci");
  if (!hasSafeDbName) {
    throw new Error(
      `UNSAFE DATABASE ACCESS PREVENTED: Database name '${dbName}' must contain 'test' or 'ci' to prevent touching development or production data.`
    );
  }

  return true;
}

/**
 * Verifies that the running Next.js server is connected to a safe test/CI database.
 * Calls /api/v1/health (which reports databaseName when APP_ENV=test).
 */
export async function assertSafeServerDatabase(
  baseUrl = process.env.TEST_BASE_URL || "http://localhost:3000"
) {
  let res;
  try {
    res = await fetch(`${baseUrl}/api/v1/health`, {
      headers: { "Cache-Control": "no-cache" },
    });
  } catch (err) {
    throw new Error(
      `SAFETY CHECK FAILED: Unable to reach test server at ${baseUrl}/api/v1/health: ${err.message}`
    );
  }

  const json = await res.json().catch(() => ({}));
  const serverDbName = json.services?.database?.databaseName;

  if (!serverDbName) {
    throw new Error(
      `SAFETY CHECK FAILED: Server at ${baseUrl} did not report its database name. Ensure the server is running with APP_ENV=test.`
    );
  }

  const safe = serverDbName.toLowerCase().includes("test") || serverDbName.toLowerCase().includes("ci");
  if (!safe) {
    throw new Error(
      `UNSAFE SERVER DATABASE: Server at ${baseUrl} is running with database '${serverDbName}', which does NOT contain 'test' or 'ci'. No integration tests may run against an unsafe server.`
    );
  }

  return true;
}

// Automatically enforce DATABASE_URL safety on import
assertSafeDatabaseUrl();

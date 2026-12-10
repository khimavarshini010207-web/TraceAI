import dotenv from 'dotenv';
import { loadConfig } from '../config.js';
import { SupabaseRepositoryAdapter } from '../storage/supabaseRepository.js';

dotenv.config();

async function main() {
  const rawDbDriver = process.env.DB_DRIVER?.trim().toLowerCase();
  const hasDbDriver = Boolean(rawDbDriver);
  const hasSsl = Boolean(process.env.SUPABASE_DB_SSL?.trim());
  const hasDbUrl = Boolean(process.env.SUPABASE_DB_URL?.trim() || process.env.DATABASE_URL?.trim());

  console.log('Environment presence check (values hidden):');
  console.log(`- DB_DRIVER present: ${hasDbDriver}${hasDbDriver ? ` (mode=${rawDbDriver})` : ''}`);
  console.log(`- SUPABASE_DB_SSL present: ${hasSsl}`);
  console.log(`- SUPABASE_DB_URL present: ${hasDbUrl}`);

  const config = loadConfig();
  for (const w of config.configWarnings) {
    console.warn(`[config warning] ${w}`);
  }

  if (config.dbDriver !== 'supabase') {
    console.error(
      `Cannot run live Supabase test: resolved dbDriver is "${config.dbDriver}". Set DB_DRIVER=supabase and SUPABASE_DB_URL in the server environment.`
    );
    process.exit(1);
  }

  const repo = new SupabaseRepositoryAdapter({
    connectionString: config.supabaseDbUrl,
    sslMode: config.supabaseDbSsl,
    caCert: config.supabaseDbCaCert,
  });

  try {
    const result = await repo.verifyConnectivity();
    console.log('Live PostgreSQL connectivity check succeeded:');
    console.log(JSON.stringify(result, null, 2));
    if (!result.allTablesPresent || !result.allRlsEnabled) {
      process.exitCode = 1;
    }
  } finally {
    await repo.close();
  }
}

main().catch((err) => {
  console.error(
    'Live Supabase PostgreSQL connectivity check failed:',
    err instanceof Error ? err.message : 'Unknown database error'
  );
  process.exit(1);
});

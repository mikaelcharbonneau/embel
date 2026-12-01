import { createTestDatabase } from "./tests/database/local-supabase";
const db = await createTestDatabase();
for (const sql of process.argv.slice(2)) { const r = await db.query(sql); for (const row of r.rows) console.log(JSON.stringify(row)); }
await db.close();

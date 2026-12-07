/** Manual / boot helper: `npm run db:seed:manifests`. Also runs as part of `npm run db:seed`. */
import { seedDemoManifests } from "@/lib/demo/fillManifests";
import { sql } from "@/db";
try {
  await seedDemoManifests();
} finally {
  await sql.end({ timeout: 5 });
}

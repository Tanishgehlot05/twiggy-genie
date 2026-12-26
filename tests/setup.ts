import { beforeAll } from "vitest";
import { getCatalogue } from "@/lib/services/catalogue";

// Starting and seeding the embedded database is slow, so it happens before any test is timed.
beforeAll(async () => { await getCatalogue(); }, 120_000);

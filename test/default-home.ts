import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Runs before each test file: one that doesn't choose its own home must never open the person's
// real database. Each file gets its own, since files run in parallel.
process.env.JOBTRACKER_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "jt-default-"));

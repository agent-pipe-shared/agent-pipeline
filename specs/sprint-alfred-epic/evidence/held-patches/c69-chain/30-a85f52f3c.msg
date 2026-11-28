fix(tools): the scratch cleaner keeps every clone whose object store a kept clone borrows through alternates

C69-I9. planScratch moves a planned directory to kept when a kept clone's
.git/objects/info/alternates names an object store inside it, directly or
through a chain; the unattended Full Verify sweep and the plan/apply CLI get
the same protection. Four fixture cases in scripts/full-verify.test.mjs.

AI-Assisted: true
Dispatch: C69-I9-SCRATCH-CLEANER-KEEPS-BORROWED-OBJECT-STORES (goldfish)

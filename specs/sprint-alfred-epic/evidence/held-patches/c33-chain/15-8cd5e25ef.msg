fix(scripts): the architecture measuring scripts print real module numbers and count lines as the boundary check does

The summary script printed undefined for the files and lines of every module; it now reads the fields the check provides. The size script counted one line more per file than the check; it now counts the same way. Each script has a small test that failed before the fix.

AI-Assisted: true
Dispatch: C33-AFM (goldfish)

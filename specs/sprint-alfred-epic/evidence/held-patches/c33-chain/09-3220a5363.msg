feat(dispatch): the briefing shows each allowed dependency of a module as an interface view, and the happy path names the project's line bound

A dispatch for one module now carries, for each allowed dependency, one computed line with its responsibility and its first public contracts (at most eight dependencies, then one summary line; a shared dependency is shown once). Nothing is stored; a module without allowed dependencies gets the byte-identical briefing it got before. The happy path says the project's line bound (default 1000) instead of a bare 1000. The cut rule and the size figures of the bounds verification are not added to the guidance, because the PO has not decided the bounds yet.

AI-Assisted: true
Dispatch: C33-AFD (goldfish)

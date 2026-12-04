test(architecture): C75 the retained-draft pins read the moved copy in docs/adr/materialized

After C75 AI the materialization moves the promoted draft pair byte for
byte to docs/adr/materialized/. The C68 close pin and the close-disposition
cases ACD005/ACD006 now read the retained pair at its moved path (QG-04,
intent unchanged: the pair is kept, and removing or editing it still makes
the closed feature's decisions unavailable).

AI-Assisted: true
Dispatch: stage-0 (elephant)

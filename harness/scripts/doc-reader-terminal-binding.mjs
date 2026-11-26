// SPDX-License-Identifier: SUL-1.0
// Committed-state course validation; no claim of reader identity or semantic completeness.
import {parseStrictJson} from '../../plugins/pipeline-core/lib/governance-event.mjs';
export const TERMINAL_READER_SCHEMA='pipeline.doc-reader-terminal-record.v1';
export const TERMINAL_READER_SCHEMA_V2='pipeline.doc-reader-terminal-record.v2';
export const parseTerminalReaderRecord=bytes=>JSON.parse(JSON.stringify(parseStrictJson(bytes)));
// Closed, digest-bound list of the HISTORICAL Reader course of one feature (PO decision 2026-10-23, batch 13, "Older-course
// reports"), extended by the PO decision of 2026-11-25 with the two rounds of the 2026-10-23 course. These six rounds were
// reviewed and published before the current course began; their phase-one/phase-two reports sit in the same evidence
// directories, bytes unchanged. A v2 course for that feature recognises exactly these twelve reports (blob digest at the
// candidate, one committed publication, never rewritten) and skips them in the round-set rule.
// It is a list of reports, not a round budget: any other round (a fourth of the current course, a renamed or deleted
// current-course report, any historical report with other bytes) is still refused by the unchanged rule below.
export const HISTORICAL_READER_COURSE=Object.freeze({featureId:'sprint-alfred-epic',rounds:Object.freeze([
  Object.freeze({id:'round-20260923a',phaseOne:'fee972f3bf1c384ae216e96a146548902610d94f27aa0a76b099a7fea64bb013',phaseTwo:'b129784ced7e4d153f5708f7aab3337e9474137f02656a0925b34c46a6495528'}),
  Object.freeze({id:'round-20260924a',phaseOne:'3a2020fae76533aa4377387a2637f72bdba4118a927fc175e142e5089d373066',phaseTwo:'56f94c47e68d92bb350e3da71c55074068da91ddc494d3fe6b81e5205d73ff69'}),
  Object.freeze({id:'round-20260927a',phaseOne:'c41b8254758c0b656d64a43881412da3a50bddc86429b892a94b455d8c8a4bec',phaseTwo:'329f37a656732a160bf38fc570810ef4c4420bb37371b905865e296d1bfcc39d'}),
  Object.freeze({id:'round-20260927b',phaseOne:'e3a04c1c123f17bec1ba2bdf28b7992f2015e3a82f06feffa24578932090998e',phaseTwo:'683251e9c6fcbe55955bc029f2014bf4274e2d64167b304ad289365aa5f45b10'}),
  // PO decision 2026-11-25 (specs/sprint-alfred-epic/evidence/reader-review/course-decision-2026-11-25.md): the 2026-10-23 course
  // closed without a binding after its two regular rounds; its four reports join this list unchanged, the open findings carry forward.
  Object.freeze({id:'round-20261023a',phaseOne:'3faae5c10aecf23f3aa28dac7127e9a643eb9a1fbd1176c3e938a3e93b4ebbb1',phaseTwo:'55abfcea03ca72b2724dc05792b584dd2b8b0191c3fc641370df6a06e725f371'}),
  Object.freeze({id:'round-20261023b',phaseOne:'963955a72110a29b468fcffc8d96b5bb1a7f575f1b8cb497e37d356662893d81',phaseTwo:'2f3115efd66ee9127b76744b9d8d5505d8f79211ab0932d33bbb597135afb1df'}),
])});
const sha=/^[a-f0-9]{64}$/,oid=/^[a-f0-9]{40}$/,id=/^[a-z0-9][a-z0-9-]{0,62}$/;
const findingId=/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const exact=(value,keys)=>value!==null&&typeof value==='object'&&!Array.isArray(value)
  &&Object.keys(value).sort().join('\0')===[...keys].sort().join('\0');
export function verifyTerminalReaderCourse({root,candidateCommit,featureId,record,api}){
  const fail=message=>{throw new api.ReaderBindingError('binding','terminal Reader: '+message);};
  const closed=(value,keys,label)=>{if(!exact(value,keys))fail(label+' field set');};
  const ancestor=(before,after)=>{if(!oid.test(before??'')||!oid.test(after??'')||api.git(root,['merge-base','--is-ancestor',before,after],'utf8').status!==0)fail('commit ancestry');};
  const snapshot=(value,historical=false)=>{
    closed(value,['commit','tree','coverage','inputs','docsetSha256'],'snapshot');
    if(!oid.test(value.commit??'')||!oid.test(value.tree??''))fail('snapshot identity');
    const actual=(historical?api.snapshotHistoricalReaderDocumentation:api.snapshotReaderDocumentation)({root,candidate:value.commit,featureId});
    if(api.gitTree(root,value.commit)!==value.tree||!api.sameJson(actual.coverage,value.coverage)
      ||!api.sameJson(actual.inputs,value.inputs)||actual.docsetSha256!==value.docsetSha256)fail('snapshot digest mismatch');
    return actual;
  };
  const blobRef=(ref,path,limit,label)=>{
    closed(ref,['path','sha256'],label);if(ref.path!==path||!sha.test(ref.sha256??''))fail(label+' reference');
    const bytes=api.readBlob(root,candidateCommit,path,limit);if(api.sha256(bytes)!==ref.sha256)fail(label+' digest mismatch');
    return bytes;
  };
  const jsonRef=(ref,path,limit,label)=>{
    const bytes=blobRef(ref,path,limit,label);
    try{return parseTerminalReaderRecord(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{fail(label+' JSON');}
  };
  const report=(ref,path,label,reviewedCommit,upper)=>{
    closed(ref,['path','sha256','publication'],label);
    closed(ref.publication,['kind','rawSha256'],label+' publication');
    if(!['raw','path-normalized'].includes(ref.publication.kind)||!sha.test(ref.publication.rawSha256??''))fail(label+' provenance');
    if(ref.publication.kind==='raw'&&ref.publication.rawSha256!==ref.sha256)fail(label+' raw digest');
    const bytes=blobRef({path:ref.path,sha256:ref.sha256},path,1024*1024,label);
    let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{fail(label+' UTF-8');}
    if(!text.trim())fail(label+' empty');
    const introduced=api.git(root,['log','--format=%H','--diff-filter=A',candidateCommit,'--',path],'utf8');
    const commits=introduced.stdout.trim()?introduced.stdout.trim().split('\n'):[];
    if(introduced.status!==0||commits.length!==1)fail(label+' immutable publication history');
    // Endpoint equality cannot erase a committed overwrite followed by a
    // restoration. Inspect every reachable change, including side branches.
    const changes=api.git(root,['log','--full-history','--no-renames','--format=%H',candidateCommit,'--',path],'utf8');
    const changeCommits=changes.stdout.trim()?changes.stdout.trim().split('\n'):[];
    if(changes.status!==0||changeCommits.length!==1||changeCommits[0]!==commits[0])fail(label+' immutable report changed');
    ancestor(reviewedCommit,commits[0]);ancestor(commits[0],upper);
    if(commits[0]===reviewedCommit||!api.readBlob(root,commits[0],path,1024*1024).equals(bytes))fail(label+' immutable report changed');
    return text;
  };
  // A report-bound adjudication quotes one literal line of each immutable report; it never infers meaning from it.
  const quote=(value,text,label)=>{
    if(typeof value!=='string'||value.length<16||value.length>300||/[\r\n]/.test(value)||value!==value.trim()||!text.includes(value))fail('adjudication '+label+' quote not found in its immutable report');
  };
  const v2=record.schema===TERMINAL_READER_SCHEMA_V2;
  closed(record,['schema','courseId','rounds','correctionBatches','ownerDecision','final','policyTransition',...(v2?['escalation']:[])],'record');
  if(![TERMINAL_READER_SCHEMA,TERMINAL_READER_SCHEMA_V2].includes(record.schema)||!id.test(record.courseId??'')
    ||!Array.isArray(record.rounds)||!(v2?[2,3]:[4]).includes(record.rounds.length)
    ||!Array.isArray(record.correctionBatches)||record.correctionBatches.length!==record.rounds.length)fail(v2?'bounded 2+1 course':'bounded 2+2 course');
  const roundCount=record.rounds.length,lastIndex=roundCount-1;
  const prefix=`specs/${featureId}/evidence/reader-review/`;
  const owner=jsonRef(record.ownerDecision,prefix+'owner-decision.json',65536,'owner decision');
  closed(owner,['schema','courseId','authority','by','decision','maxRounds','maxCorrectionBatches',...(v2?['prohibitFourthReview','lastReviewedCommit']:['prohibitFifthReview','fourthReviewedCommit']),'acceptedFindingIds','source'],'owner decision');
  if(owner.schema!==(v2?'pipeline.doc-reader-terminal-owner-decision.v2':'pipeline.doc-reader-terminal-owner-decision.v1')||owner.courseId!==record.courseId||owner.authority!=='documentation-owner'
    ||typeof owner.by!=='string'||!owner.by.trim()||owner.by.length>120||owner.decision!=='authorize-terminal-correction'
    ||owner.maxRounds!==(v2?3:4)||owner.maxCorrectionBatches!==(v2?3:4)||owner[v2?'prohibitFourthReview':'prohibitFifthReview']!==true
    ||!Array.isArray(owner.acceptedFindingIds)||owner.acceptedFindingIds.length>256
    ||new Set(owner.acceptedFindingIds).size!==owner.acceptedFindingIds.length)fail('owner course authority');
  const policySources=['harness/reader-review-protocol.md','plugins/pipeline-core/skills/reader-review/SKILL.md'];
  if(typeof owner.source?.path!=='string'||!(policySources.includes(owner.source.path)||(owner.source.path.startsWith(prefix)
    &&/^[a-z0-9][a-z0-9-]{0,95}\.md$/.test(owner.source.path.slice(prefix.length)))))fail('owner decision source path');
  blobRef(owner.source,owner.source.path,65536,'owner decision source');
  const roundIds=new Set(),expectedPaths=new Set(),allCommits=new Set(),accepted=new Set();
  snapshot(record.final);ancestor(record.final.commit,candidateCommit);
  const finalNow=api.snapshotReaderDocumentation({root,candidate:candidateCommit,featureId});
  if(record.final.docsetSha256!==finalNow.docsetSha256||!api.sameJson(record.final.coverage,finalNow.coverage)
    ||!api.sameJson(record.final.inputs,finalNow.inputs))fail('post-closure document or input drift');
  for(let index=0;index<roundCount;index++){
    const round=record.rounds[index],batch=record.correctionBatches[index];
    const isSingleDelta=v2&&index===1&&round?.mode==='delta-single';
    closed(round,isSingleDelta?['id','mode','reviewed','delta','disposition']:['id','mode','reviewed','phaseOne','phaseTwo','disposition'],'round');
    if(!id.test(round.id??'')||roundIds.has(round.id)||!(index%2===0?['complete']:(v2?['complete','corrections-only','delta-single']:['complete','corrections-only'])).includes(round.mode))fail('round ordering or mode');
    roundIds.add(round.id);snapshot(round.reviewed,true);
    closed(batch,['afterRound','commits'],'correction batch');
    if(batch.afterRound!==index+1||!Array.isArray(batch.commits)||batch.commits.length<1||batch.commits.length>32)fail('correction batch bound');
    const upper=index===lastIndex?record.final.commit:record.rounds[index+1].reviewed.commit;
    ancestor(round.reviewed.commit,upper);let previous=round.reviewed.commit;
    for(const commit of batch.commits){
      if(commit===previous||allCommits.has(commit))fail('duplicate or pre-review correction');
      ancestor(previous,commit);ancestor(commit,upper);allCommits.add(commit);previous=commit;
    }
    const changed=api.git(root,['log','--format=%H',`${round.reviewed.commit}..${upper}`,'--',...api.READER_REVIEW_PATHS,...api.READER_REVIEW_INPUT_PATHS],'utf8');
    if(changed.status!==0)fail('correction history unavailable');
    const changeCommits=changed.stdout.trim()?changed.stdout.trim().split('\n'):[];
    if(changeCommits.length>32||!api.sameJson([...new Set(changeCommits)].sort(),[...batch.commits].sort()))fail('unlisted correction or input change');
    const texts={};
    if(isSingleDelta){
      if(typeof api.snapshotDeltaReaderDocumentation!=='function'||typeof api.assertNoUnchangedDocFindings!=='function')fail('delta reader API unavailable');
      const deltaSnap=api.snapshotDeltaReaderDocumentation({root,candidate:round.reviewed.commit,featureId,previousCommit:record.rounds[0].reviewed.commit});
      if(!deltaSnap.deltaEligible)fail('RDB-DELTA-NOT-ELIGIBLE');
      const deltaPath=prefix+'delta/'+round.id+'.md';expectedPaths.add(deltaPath);
      const deltaText=report(round.delta,deltaPath,'delta',round.reviewed.commit,upper);
      api.assertNoUnchangedDocFindings(deltaText,deltaSnap.unchangedFiles);
    }else{
      for(const [field,phase] of [['phaseOne','phase-one'],['phaseTwo','phase-two']]){
        const path=prefix+phase+'/'+round.id+'.md';expectedPaths.add(path);texts[field]=report(round[field],path,field,round.reviewed.commit,upper);
      }
    }
    const path=prefix+'disposition/'+round.id+'.json';expectedPaths.add(path);
    const disposition=jsonRef(round.disposition,path,256*1024,'disposition');
    closed(disposition,['schema','round','status','findings'],'disposition');
    if(disposition.schema!=='pipeline.doc-reader-terminal-disposition.v1'||disposition.round!==round.id
      ||disposition.status!=='resolved'||!Array.isArray(disposition.findings)||disposition.findings.length<1||disposition.findings.length>256)fail('disposition or early closure');
    const ids=new Set(),quotes=new Set();
    for(const finding of disposition.findings){
      const adjudicated=finding?.status==='adjudicated';
      closed(finding,['id','class','status','resolutionCommit',...(adjudicated?['adjudication']:[])],'finding');
      if(!findingId.test(finding.id??'')||ids.has(finding.id)||!['cut','fileline','reordering'].includes(finding.class))fail('finding identity');ids.add(finding.id);
      if(finding.status==='resolved'){
        if(!batch.commits.includes(finding.resolutionCommit))fail('finding resolution outside its correction batch');
      }else if(finding.status==='accepted'){
        const key=round.id+'/'+finding.id;
        if(finding.resolutionCommit!==null||!owner.acceptedFindingIds.includes(key))fail('unaccepted finding');accepted.add(key);
      }else if(adjudicated){
        // The phase-two Reader's own expressed decline of a phase-one finding: bound to that round's immutable
        // phase-two report. Not a correction, not an owner acceptance; nothing here can judge the Reader's reasoning.
        if(finding.resolutionCommit!==null)fail('adjudicated finding names a resolution');
        const a=finding.adjudication;closed(a,['report','phaseOneQuote','phaseTwoQuote'],'adjudication');
        closed(a.report,['path','sha256'],'adjudication report');
        if(a.report.path!==round.phaseTwo.path||a.report.sha256!==round.phaseTwo.sha256)fail('adjudication outside its own phase-two report');
        quote(a.phaseOneQuote,texts.phaseOne,'phase-one');quote(a.phaseTwoQuote,texts.phaseTwo,'phase-two');
        if(a.phaseOneQuote===a.phaseTwoQuote||quotes.has(a.phaseOneQuote))fail('adjudication quote reused');quotes.add(a.phaseOneQuote);
      }else fail('unresolved finding');
    }
  }
  if(!api.sameJson([...accepted].sort(),[...owner.acceptedFindingIds].sort())||owner[v2?'lastReviewedCommit':'fourthReviewedCommit']!==record.rounds[lastIndex].reviewed.commit)fail(v2?'owner finding or last-round binding':'owner finding or fourth-round binding');
  if(v2){
    if(roundCount===2){if(record.escalation!==null)fail('spurious third-round escalation');}
    else{
      const escalation=record.escalation;
      closed(escalation,['afterRound','reason','source'],'third-round escalation');
      if(escalation.afterRound!==2||typeof escalation.reason!=='string'||!escalation.reason.trim()
        ||escalation.reason.length>500)fail('third-round escalation reason or position');
      if(typeof escalation.source?.path!=='string'||!escalation.source.path.startsWith(prefix)
        ||!/^[a-z0-9][a-z0-9-]{0,95}\.md$/.test(escalation.source.path.slice(prefix.length)))fail('third-round escalation source path');
      const bytes=blobRef(escalation.source,escalation.source.path,65536,'third-round escalation source');
      let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{fail('third-round escalation source UTF-8');}
      if(!text.trim())fail('third-round escalation source empty');
      const additions=api.git(root,['log','--format=%H','--diff-filter=A',candidateCommit,'--',escalation.source.path],'utf8');
      const commits=additions.stdout.trim()?additions.stdout.trim().split('\n'):[];
      const history=api.git(root,['log','--full-history','--no-renames','--format=%H',candidateCommit,'--',escalation.source.path],'utf8');
      const changes=history.stdout.trim()?history.stdout.trim().split('\n'):[];
      if(additions.status!==0||history.status!==0||commits.length!==1||changes.length!==1||changes[0]!==commits[0])fail('third-round escalation immutable source history');
      // The third reviewed snapshot may be the justification publication
      // commit itself; later publication cannot authorize that earlier review.
      ancestor(record.correctionBatches[1].commits.at(-1),commits[0]);
      ancestor(commits[0],record.rounds[2].reviewed.commit);
      if(!api.readBlob(root,record.rounds[2].reviewed.commit,escalation.source.path,65536).equals(bytes))fail('third-round escalation prelaunch digest');
    }
  }
  // The typed historical-course list (v2 only): the older course's reports are part of the expected round set, but only
  // as exactly the listed, digest-bound, once-published reports.
  if(v2&&featureId===HISTORICAL_READER_COURSE.featureId){
    for(const old of HISTORICAL_READER_COURSE.rounds){
      for(const [phase,digest] of [['phase-one',old.phaseOne],['phase-two',old.phaseTwo]]){
        const path=prefix+phase+'/'+old.id+'.md';
        blobRef({path,sha256:digest},path,1024*1024,'historical-course report');
        const changes=api.git(root,['log','--full-history','--no-renames','--format=%H',candidateCommit,'--',path],'utf8');
        if(changes.status!==0||changes.stdout.trim().split('\n').filter(Boolean).length!==1)fail('historical-course report immutable history');
        expectedPaths.add(path);
      }
    }
  }
  // Include added-then-deleted reports: changing round IDs cannot erase a fifth committed round.
  const evidenceDirs=[prefix+'phase-one/',prefix+'phase-two/',prefix+'delta/',prefix+'disposition/'];
  const history=api.git(root,['log','--format=','--name-only','--diff-filter=A',candidateCommit,'--',...evidenceDirs],'utf8');
  if(history.status!==0||history.stdout.length>1024*1024)fail('course evidence history unavailable');
  for(const path of history.stdout.split('\n').filter(Boolean))if(!expectedPaths.has(path))fail(v2?'unlisted fourth or renamed committed round':'unlisted fifth or renamed committed round');
  const tree=api.git(root,['ls-tree','-r','--name-only',candidateCommit,'--',...evidenceDirs],'utf8');
  if(tree.status!==0||!api.sameJson(tree.stdout.trim().split('\n').sort(),[...expectedPaths].sort()))fail('missing or extra round evidence');
  const fourth=record.rounds[lastIndex].reviewed.inputs,final=record.final.inputs;
  if(fourth.capabilityInventorySha256!==final.capabilityInventorySha256||fourth.governanceSha256!==final.governanceSha256)fail('unreviewed inventory or governance transition');
  if(fourth.readerProtocolSha256===final.readerProtocolSha256){if(record.policyTransition!==null)fail('spurious policy transition');}
  else{
    const transition=record.policyTransition;
    closed(transition,['fromSha256','toSha256','commit'],'policy transition');
    if(transition.fromSha256!==fourth.readerProtocolSha256||transition.toSha256!==final.readerProtocolSha256
      ||!record.correctionBatches[lastIndex].commits.includes(transition.commit))fail('unbound policy transition');
    if(api.sha256(api.readBlob(root,transition.commit,'harness/reader-review-protocol.md',1024*1024))!==transition.toSha256)fail('policy transition commit');
  }
  return {reviewedCommit:record.rounds[lastIndex].reviewed.commit,docsetSha256:finalNow.docsetSha256};
}

const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const fixture=()=>({workbook:'icm-week9-v1',completed:['00-start'],notes:{'00-start':'own observation'},studio:{options:{tile:16,mode:'focus',focus:.4,strength:1},completed:[],notes:{'studio-0':'image works'},walkthrough:{'studio-0':3}}});
async function makeTempRoot(t,prefix='icm-progress-test-'){const root=await fs.mkdtemp(path.join(os.tmpdir(),prefix));t.after(async()=>{const real=await fs.realpath(root),tmp=await fs.realpath(os.tmpdir());assert.equal(path.dirname(real).toLowerCase(),tmp.toLowerCase());assert(path.basename(real).startsWith(prefix));await fs.rm(real,{recursive:true,force:true});});return root;}
test('immutable local snapshots, revision conflicts and exact restoration',async t=>{const {createProgressStore}=require('./progress-store.cjs'),root=await makeTempRoot(t);const store=createProgressStore(root);assert.equal(await store.current(),null);const p=fixture(),first=await store.save({revision:null,progress:p,session:{stage:2,line:4}});assert.deepEqual(first.progress,p);assert.equal(first.session.stage,2);const again=await store.save({revision:first.revision,progress:p,session:{stage:2,line:4}});assert.equal(again.revision,first.revision,'unchanged state should not create duplicate snapshots');await assert.rejects(store.save({revision:null,progress:p,session:{stage:1,line:0}}),e=>e.status===409);p.studio.notes['studio-0']='new own note';const second=await store.save({revision:first.revision,progress:p,session:{stage:3,line:8}});assert.notEqual(second.revision,first.revision);const restored=await createProgressStore(root).current();assert.deepEqual(restored.progress,p);assert.equal(restored.session.line,8);const files=await fs.readdir(path.join(root,'backups/progress'));assert.equal(files.filter(n=>n!=='current.json').length,2);});
test('invalid fields and destination paths are rejected without writes',async t=>{const {createProgressStore}=require('./progress-store.cjs'),root=await makeTempRoot(t);const store=createProgressStore(root);for(const payload of [{revision:null,progress:fixture(),session:{stage:8,line:0}},{revision:null,progress:{...fixture(),notes:{'__bad-id':'x'}},session:{stage:1,line:0}},{revision:null,progress:fixture(),session:{stage:1,line:0},path:'../other.json'}])await assert.rejects(store.save(payload),e=>e.status===400);await assert.rejects(fs.access(path.join(root,'backups')));});
test('[mount-fixture] rejects non-native mounted or redirected hot progress paths after resolution',async t=>{
 const {createProgressStore,verifyProgressBackingVolume}=require('./progress-store.cjs');
 assert.equal(typeof verifyProgressBackingVolume,'function','verifyProgressBackingVolume must be exported');
 const root=await makeTempRoot(t),realRoot=await fs.realpath(root),rootStat=await fs.stat(realRoot);
 const foreignDev=typeof rootStat.dev==='bigint'?rootStat.dev+1n:rootStat.dev+1;
 const progressDir=path.join(realRoot,'backups','progress');
 await fs.mkdir(progressDir,{recursive:true});
 const mountedDirFs={
  async stat(p){const s=await fs.stat(p);const r=await fs.realpath(p);if(r===progressDir||r.startsWith(progressDir+path.sep))return Object.assign(Object.create(Object.getPrototypeOf(s)),s,{dev:foreignDev});return s;}
 };
 const dirReport=await verifyProgressBackingVolume(root,{fsOps:mountedDirFs});
 assert.equal(dirReport.ok,false);
 assert.equal(dirReport.tier,'hot');
 assert.equal(dirReport.native,false);
 assert.equal(dirReport.reason,'non-native-device');
 const mountedStore=createProgressStore(root,{fsOps:mountedDirFs});
 await assert.rejects(mountedStore.save({revision:null,progress:fixture(),session:{stage:1,line:0}}),e=>e.status===500&&e.code==='NON_NATIVE_VOLUME');
 await assert.rejects(fs.access(path.join(progressDir,'current.json')));

 const nativeStore=createProgressStore(root);
 await nativeStore.save({revision:null,progress:fixture(),session:{stage:2,line:3}});
 const currentFile=path.join(progressDir,'current.json');
 const mountedFileFs={
  async stat(p){const s=await fs.stat(p);const r=await fs.realpath(p);if(r===currentFile)return Object.assign(Object.create(Object.getPrototypeOf(s)),s,{dev:foreignDev});return s;}
 };
 const fileReport=await verifyProgressBackingVolume(root,{fsOps:mountedFileFs});
 assert.equal(fileReport.ok,false);
 assert.equal(fileReport.reason,'non-native-device');
 await assert.rejects(createProgressStore(root,{fsOps:mountedFileFs}).current(),e=>e.status===500&&e.code==='NON_NATIVE_VOLUME');

 const redirectedFs={
  async realpath(p){const resolved=await fs.realpath(p);const rel=path.relative(realRoot,resolved);if(rel===''||(!rel.startsWith('..')&&!path.isAbsolute(rel)))return path.posix.join('/Volumes/ExternalStudio',rel.split(path.sep).join('/'));return resolved;},
  async stat(p){const mapped=String(p).startsWith('/Volumes/ExternalStudio')?path.join(realRoot,String(p).slice('/Volumes/ExternalStudio'.length)):p;const s=await fs.stat(mapped);return Object.assign(Object.create(Object.getPrototypeOf(s)),s,{dev:foreignDev});},
  async lstat(p){const mapped=String(p).startsWith('/Volumes/ExternalStudio')?path.join(realRoot,String(p).slice('/Volumes/ExternalStudio'.length)):p;return fs.lstat(mapped);}
 };
 const redirectReport=await verifyProgressBackingVolume(root,{fsOps:redirectedFs});
 assert.equal(redirectReport.ok,false);
 assert.equal(redirectReport.native,false);
 assert.equal(redirectReport.reason,'non-native-mount-path');
 assert(redirectReport.resolvedPath.startsWith('/Volumes/ExternalStudio/'));
 await assert.rejects(createProgressStore(root,{fsOps:redirectedFs}).current(),e=>e.status===500&&e.code==='NON_NATIVE_VOLUME');
});
test('legitimate native path and same-volume symlink or hard-link controls pass backing-volume verification',async t=>{
 const {createProgressStore,verifyProgressBackingVolume}=require('./progress-store.cjs');
 const base=await makeTempRoot(t),realBase=await fs.realpath(base);
 const nativeRoot=path.join(realBase,'native-workspace'),aliasRoot=path.join(realBase,'same-volume-alias');
 await fs.mkdir(nativeRoot);
 await fs.symlink(nativeRoot,aliasRoot,process.platform==='win32'?'junction':'dir');

 const nativeStore=createProgressStore(nativeRoot);
 const first=await nativeStore.save({revision:null,progress:fixture(),session:{stage:2,line:5}});
 const nativeReport=await verifyProgressBackingVolume(nativeRoot);
 assert.equal(nativeReport.ok,true);
 assert.equal(nativeReport.tier,'hot');
 assert.equal(nativeReport.native,true);
 assert.equal(nativeReport.exists,true);
 assert.equal(nativeReport.targetDev,nativeReport.rootDev);
 assert.equal(nativeReport.resolvedPath,path.join(nativeRoot,'backups','progress','current.json'));

 const aliasReport=await verifyProgressBackingVolume(aliasRoot);
 assert.equal(aliasReport.ok,true);
 assert.equal(aliasReport.native,true);
 assert.equal(aliasReport.targetDev,aliasReport.rootDev);
 assert.equal(aliasReport.resolvedPath,path.join(nativeRoot,'backups','progress','current.json'));
 const aliasStore=createProgressStore(aliasRoot);
 const restoredViaAlias=await aliasStore.current();
 assert.equal(restoredViaAlias.revision,first.revision);
 const p2=fixture();p2.studio.notes['studio-0']='updated via same-volume alias';
 const second=await aliasStore.save({revision:first.revision,progress:p2,session:{stage:3,line:7}});
 assert.notEqual(second.revision,first.revision);
 assert.equal((await nativeStore.current()).progress.studio.notes['studio-0'],'updated via same-volume alias');

 const directLink=path.join(realBase,'current-link.json');
 await fs.symlink(path.join(nativeRoot,'backups','progress','current.json'),directLink);
 const linkReport=await verifyProgressBackingVolume(nativeRoot,{target:directLink});
 assert.equal(linkReport.ok,true);
 assert.equal(linkReport.native,true);
 assert.equal(linkReport.resolvedPath,path.join(nativeRoot,'backups','progress','current.json'));

 const hardLinkSource=path.join(realBase,'hardlink-current.json');
 const currentPath=path.join(nativeRoot,'backups','progress','current.json');
 await fs.copyFile(currentPath,hardLinkSource);
 await fs.unlink(currentPath);
 await fs.link(hardLinkSource,currentPath);
 const hardLinkReport=await verifyProgressBackingVolume(nativeRoot);
 assert.equal(hardLinkReport.ok,true);
 assert.equal(hardLinkReport.native,true);
 assert.equal((await nativeStore.current()).revision,second.revision);
});
test('[mount-fixture] declared cold-backup paths remain permitted while preserving hot revision and restore semantics',async t=>{
 const {createProgressStore,verifyProgressBackingVolume}=require('./progress-store.cjs');
 const {backupWorkspace}=require('./setup.cjs');
 const root=await makeTempRoot(t),realRoot=await fs.realpath(root),rootStat=await fs.stat(realRoot);
 const coldDev=typeof rootStat.dev==='bigint'?rootStat.dev+2n:rootStat.dev+2;
 const sessionsDir=path.join(realRoot,'backups','sessions');
 const archiveDir=path.join(realRoot,'cold-archive');
 await fs.mkdir(sessionsDir,{recursive:true});
 await fs.mkdir(archiveDir,{recursive:true});

 const coldMountFs={
  async realpath(p){const r=await fs.realpath(p);if(r===archiveDir||r.startsWith(archiveDir+path.sep))return path.posix.join('/Volumes/ColdArchive',path.relative(archiveDir,r).split(path.sep).join('/'));return r;},
  async stat(p){const mapped=String(p).startsWith('/Volumes/ColdArchive')?path.join(archiveDir,String(p).slice('/Volumes/ColdArchive'.length)):p;const s=await fs.stat(mapped);const r=await fs.realpath(mapped);if(r===sessionsDir||r.startsWith(sessionsDir+path.sep)||r===archiveDir||r.startsWith(archiveDir+path.sep))return Object.assign(Object.create(Object.getPrototypeOf(s)),s,{dev:coldDev});return s;}
 };

 const coldSessionsReport=await verifyProgressBackingVolume(root,{target:'backups/sessions',fsOps:coldMountFs});
 assert.equal(coldSessionsReport.ok,true);
 assert.equal(coldSessionsReport.tier,'cold');
 assert.equal(coldSessionsReport.coldPermitted,true);
 assert.equal(coldSessionsReport.native,false);

 const coldArchiveReport=await verifyProgressBackingVolume(root,{target:archiveDir,coldBackupPaths:[archiveDir],fsOps:coldMountFs});
 assert.equal(coldArchiveReport.ok,true);
 assert.equal(coldArchiveReport.tier,'cold');
 assert.equal(coldArchiveReport.coldPermitted,true);
 assert.equal(coldArchiveReport.native,false);

 const nonNativeHotFs={
  async stat(p){const s=await fs.stat(p);const r=await fs.realpath(p);if(r.startsWith(path.join(realRoot,'backups','progress')))return Object.assign(Object.create(Object.getPrototypeOf(s)),s,{dev:coldDev});return s;}
 };
 await fs.mkdir(path.join(realRoot,'backups','progress'),{recursive:true});
 const hotNotExempt=await verifyProgressBackingVolume(root,{coldBackupPaths:['backups/progress/current.json','backups/progress'],fsOps:nonNativeHotFs});
 assert.equal(hotNotExempt.ok,false);
 assert.equal(hotNotExempt.tier,'hot');
 assert.equal(hotNotExempt.coldPermitted,false);

 const store=createProgressStore(root,{fsOps:coldMountFs});
 const p=fixture();
 const first=await store.save({revision:null,progress:p,session:{stage:2,line:4}});
 await assert.rejects(store.save({revision:null,progress:p,session:{stage:1,line:0}}),e=>e.status===409);
 p.studio.notes['studio-0']='preserved hot note alongside cold backups';
 const second=await store.save({revision:first.revision,progress:p,session:{stage:4,line:9}});
 const restored=await createProgressStore(root,{fsOps:coldMountFs}).current();
 assert.equal(restored.revision,second.revision);
 assert.equal(restored.progress.studio.notes['studio-0'],'preserved hot note alongside cold backups');

 const coldSnapshot=await backupWorkspace({root});
 assert.equal(coldSnapshot.created,true);
 assert.equal(coldSnapshot.files,1);
 const originalBytes=await fs.readFile(path.join(realRoot,'backups','progress','current.json'));
 assert.deepEqual(await fs.readFile(path.join(coldSnapshot.path,'backups','progress','current.json')),originalBytes);
});
module.exports={fixture};

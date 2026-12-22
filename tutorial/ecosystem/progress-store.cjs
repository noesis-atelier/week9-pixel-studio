'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const LESSONS='00-start,01-language,02-coordinates,03-animation,04-decisions,05-functions,06-mapping,07-loops,08-collections,09-color,10-image,11-sampling,12-rgba,13-mirror,14-time,15-project,16-slit,17-camera,18-video,19-debug'.split(',');
const STAGES=Array.from({length:7},(_,i)=>'studio-'+i),MAX_BYTES=2*1024*1024;
const NON_NATIVE_MOUNT_PREFIXES=['/Volumes/','/mnt/','/media/','/run/media/','/net/'];
const DEFAULT_COLD_BACKUP_PATHS=['backups/sessions'];
const ACTIVE_PROGRESS_RELATIVE=path.posix.join('backups','progress','current.json');
function fault(status,message,extra){return Object.assign(new Error(message),{status,...extra});}
function object(value){return value&&typeof value==='object'&&!Array.isArray(value);}
function fields(value,allowed){if(!object(value)||Object.keys(value).some(k=>!allowed.includes(k)))throw fault(400,'Unexpected backup fields.');}
function list(value,allowed){if(value===undefined)return [];if(!Array.isArray(value)||value.some(x=>!allowed.includes(x)))throw fault(400,'Invalid completed stage or lesson.');return [...new Set(value)].sort();}
function notes(value,allowed,numeric=false){if(value===undefined)return {};fields(value,allowed);return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,v])=>{if(numeric?(!Number.isInteger(v)||v<0||v>50):(typeof v!=='string'||v.length>20000))throw fault(400,'Invalid observation or step.');return [key,v];}));}
function normalizeProgress(p){
 fields(p,['workbook','completed','notes','studio']);if(p.workbook!=='icm-week9-v1')throw fault(400,'Use this workbook’s progress format.');
 const s=p.studio||{};fields(s,['options','completed','notes','walkthrough']);const o=s.options||{};fields(o,['tile','mode','focus','strength']);
 const options={tile:o.tile??16,mode:o.mode??'focus',focus:o.focus??.4,strength:o.strength??1};
 if(!Number.isInteger(options.tile)||options.tile<4||options.tile>40||!['focus','gray','invert'].includes(options.mode)||[options.focus,options.strength].some(v=>typeof v!=='number'||!Number.isFinite(v)||v<0||v>1))throw fault(400,'Invalid illustration settings.');
 return {workbook:'icm-week9-v1',completed:list(p.completed,LESSONS),notes:notes(p.notes,LESSONS),studio:{options,completed:list(s.completed,STAGES),notes:notes(s.notes,STAGES),walkthrough:notes(s.walkthrough,STAGES,true)}};
}
function normalizeSession(s){fields(s,['stage','line']);if(!Number.isInteger(s.stage)||s.stage<1||s.stage>7||!Number.isInteger(s.line)||s.line<0||s.line>100)throw fault(400,'Invalid resume position.');return {stage:s.stage,line:s.line};}
function digest(progress,session){return crypto.createHash('sha256').update(JSON.stringify({progress,session})).digest('hex');}
function bindFs(fsOps){
 return {realpath:fsOps?.realpath||fs.realpath,stat:fsOps?.stat||fs.stat,lstat:fsOps?.lstat||fs.lstat,mkdir:fsOps?.mkdir||fs.mkdir,readFile:fsOps?.readFile||fs.readFile,writeFile:fsOps?.writeFile||fs.writeFile,rename:fsOps?.rename||fs.rename};
}
function normalizePosix(p){return String(p).replace(/\\/g,'/');}
function isNonNativeMountPath(resolvedPath,prefixes=NON_NATIVE_MOUNT_PREFIXES){
 const normalized=normalizePosix(resolvedPath);
 if(normalized.startsWith('//'))return true;
 const fold=process.platform==='win32'||process.platform==='darwin',hay=fold?normalized.toLowerCase():normalized;
 return prefixes.some(prefix=>{const norm=normalizePosix(prefix),trimmed=norm.endsWith('/')?norm.slice(0,-1):norm,p=fold?trimmed.toLowerCase():trimmed;return hay===p||hay.startsWith(p+'/');});
}
function withinBase(base,candidate){const rel=path.relative(base,candidate);return rel===''||(rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel));}
function matchesDeclaredColdPath(rawRoot,realRoot,targetPath,resolvedPath,coldBackupPaths){
 const hotRaw=path.resolve(rawRoot,'backups','progress'),hotReal=path.resolve(realRoot,'backups','progress');
 if(withinBase(hotRaw,targetPath)||withinBase(hotReal,targetPath)||withinBase(hotReal,resolvedPath))return false;
 return [...DEFAULT_COLD_BACKUP_PATHS,...(coldBackupPaths||[])].some(entry=>{
  if(typeof entry!=='string'||!entry.trim())return false;
  const rawCandidate=path.isAbsolute(entry)?path.resolve(entry):path.resolve(rawRoot,entry);
  const realCandidate=path.isAbsolute(entry)?path.resolve(entry):path.resolve(realRoot,entry);
  return withinBase(rawCandidate,targetPath)||withinBase(realCandidate,targetPath)||withinBase(realCandidate,resolvedPath);
 });
}
async function resolveExistingTarget(targetPath,io){
 let current=targetPath,missing=[];
 while(true){
  try{
   const resolved=await io.realpath(current),stat=await io.stat(resolved);
   return {exists:missing.length===0,resolvedPath:missing.length?path.join(resolved,...missing):resolved,stat,brokenSymlink:false};
  }catch(e){
   if(e.code!=='ENOENT')throw e;
   try{if((await io.lstat(current)).isSymbolicLink())return {exists:false,resolvedPath:null,stat:null,brokenSymlink:true};}catch(le){if(le.code!=='ENOENT')throw le;}
   const parent=path.dirname(current);if(parent===current)throw e;
   missing.unshift(path.basename(current));current=parent;
  }
 }
}
async function verifyProgressBackingVolume(root,options={}){
 const io=bindFs(options.fsOps),prefixes=options.nonNativePrefixes||NON_NATIVE_MOUNT_PREFIXES;
 const rawRoot=path.resolve(root),realRoot=await io.realpath(rawRoot),rootStat=await io.stat(realRoot);
 const expectedDev=options.nativeDev!==undefined?options.nativeDev:(options.nativeRoot?(await io.stat(await io.realpath(path.resolve(options.nativeRoot)))).dev:rootStat.dev);
 const targetArg=options.target||ACTIVE_PROGRESS_RELATIVE;
 const targetPath=path.isAbsolute(targetArg)?path.resolve(targetArg):path.resolve(rawRoot,targetArg);
 const resolved=await resolveExistingTarget(targetPath,io);
 if(resolved.brokenSymlink)return {ok:false,tier:'hot',native:false,coldPermitted:false,exists:false,targetPath,resolvedPath:null,rootDev:expectedDev,targetDev:null,reason:'broken-symlink',detail:'Active progress target is a broken symbolic link.'};
 const isCold=matchesDeclaredColdPath(rawRoot,realRoot,targetPath,resolved.resolvedPath,options.coldBackupPaths);
 const targetNative=!isNonNativeMountPath(resolved.resolvedPath,prefixes)&&resolved.stat.dev===expectedDev;
 if(isCold)return {ok:true,tier:'cold',native:targetNative,coldPermitted:true,exists:resolved.exists,targetPath,resolvedPath:resolved.resolvedPath,rootDev:expectedDev,targetDev:resolved.stat.dev,reason:null,detail:'Declared cold-backup path is permitted outside hot native storage.'};
 const checks=[[realRoot,rootStat]];
 if(!isNonNativeMountPath(realRoot,prefixes)&&(!options.target||targetArg===ACTIVE_PROGRESS_RELATIVE)){
  let walk=rawRoot;
  for(const part of ['backups','progress']){
   walk=path.join(walk,part);
   try{const segReal=await io.realpath(walk),segStat=await io.stat(segReal);checks.push([segReal,segStat]);}catch(e){if(e.code!=='ENOENT')throw e;break;}
  }
 }
 checks.push([resolved.resolvedPath,resolved.stat]);
 for(const [segPath,segStat] of checks){
  if(isNonNativeMountPath(segPath,prefixes))return {ok:false,tier:'hot',native:false,coldPermitted:false,exists:resolved.exists,targetPath,resolvedPath:resolved.resolvedPath,rootDev:expectedDev,targetDev:segStat.dev,reason:'non-native-mount-path',detail:'Active progress store resolves to a non-native mounted path.'};
  if(segStat.dev!==expectedDev)return {ok:false,tier:'hot',native:false,coldPermitted:false,exists:resolved.exists,targetPath,resolvedPath:resolved.resolvedPath,rootDev:expectedDev,targetDev:segStat.dev,reason:'non-native-device',detail:'Active progress store backing device differs from the native workspace volume.'};
 }
 return {ok:true,tier:'hot',native:true,coldPermitted:false,exists:resolved.exists,targetPath,resolvedPath:resolved.resolvedPath,rootDev:expectedDev,targetDev:resolved.stat.dev,reason:null,detail:`Resolved progress store path stays on the native local volume (device ${String(resolved.stat.dev)}).`};
}
function createProgressStore(root,options={}){
 root=path.resolve(root);let queue=Promise.resolve();const io=bindFs(options.fsOps);
 async function assertNativeVolume(target){
  const report=await verifyProgressBackingVolume(root,{...options,fsOps:io,target});
  if(!report.ok)throw fault(500,report.detail,{code:'NON_NATIVE_VOLUME',volume:report});
  return report;
 }
 async function directory(create){
  const report=await assertNativeVolume();
  const realRoot=await io.realpath(root);let current=realRoot;
  for(const name of ['backups','progress']){
   current=path.join(current,name);
   if(create)await io.mkdir(current).catch(e=>{if(e.code!=='EEXIST')throw e;});
   let stat;try{stat=await io.lstat(current);}catch(e){if(!create&&e.code==='ENOENT')return null;throw e;}
   if(stat.isSymbolicLink()||!stat.isDirectory())throw fault(500,'Backup folder must be a local directory.');
   const real=await io.realpath(current),rel=path.relative(realRoot,real);
   if(rel.startsWith('..')||path.isAbsolute(rel))throw fault(500,'Backup folder is outside this study workspace.');
   const realStat=await io.stat(real);
   if(isNonNativeMountPath(real,options.nonNativePrefixes)||realStat.dev!==report.rootDev)throw fault(500,'Active progress store backing device differs from the native workspace volume.',{code:'NON_NATIVE_VOLUME'});
   current=real;
  }
  return current;
 }
 async function current(){
  const dir=await directory(false);if(!dir)return null;
  const file=path.join(dir,'current.json');
  let stat;try{stat=await io.lstat(file);}catch(e){if(e.code==='ENOENT')return null;throw e;}
  if(stat.isSymbolicLink()||!stat.isFile()||stat.size>MAX_BYTES)throw fault(500,'The current backup is not a valid local file.');
  await assertNativeVolume(file);
  const value=JSON.parse(await io.readFile(file,'utf8'));
  if(!/^[a-f0-9-]{36}$/.test(value.revision||''))throw fault(500,'The backup revision is invalid.');
  const progress=normalizeProgress(value.progress),session=normalizeSession(value.session);
  if(value.hash!==digest(progress,session))throw fault(500,'The backup checksum did not match.');
  return {...value,progress,session};
 }
 async function write(payload){
  fields(payload,['revision','progress','session']);
  if(payload.revision!==null&&!/^[a-f0-9-]{36}$/.test(payload.revision||''))throw fault(400,'Invalid backup revision.');
  const progress=normalizeProgress(payload.progress),session=normalizeSession(payload.session),previous=await current();
  if((previous?.revision??null)!==payload.revision)throw fault(409,'A newer backup is available.',{current:previous});
  const hash=digest(progress,session);if(previous?.hash===hash)return previous;
  const dir=await directory(true),revision=crypto.randomUUID(),updatedAt=new Date().toISOString(),envelope={schema:1,revision,updatedAt,hash,progress,session},bytes=JSON.stringify(envelope,null,2)+'\n';
  if(Buffer.byteLength(bytes)>MAX_BYTES)throw fault(413,'Progress backup is too large.');
  const stamp=updatedAt.replace(/[:.]/g,'-'),snapshot=path.join(dir,stamp+'-'+revision+'.json'),temporary=path.join(dir,'current-'+revision+'.tmp');
  await io.writeFile(snapshot,bytes,{flag:'wx'});await io.writeFile(temporary,bytes,{flag:'wx'});await io.rename(temporary,path.join(dir,'current.json'));
  return envelope;
 }
 return {current,save(payload){const result=queue.then(()=>write(payload));queue=result.catch(()=>{});return result;}};
}
module.exports={createProgressStore,verifyProgressBackingVolume,isNonNativeMountPath,normalizeProgress,normalizeSession,MAX_BYTES,NON_NATIVE_MOUNT_PREFIXES,DEFAULT_COLD_BACKUP_PATHS,fault};

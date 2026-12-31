"""Headless gallery checks with an in-memory bridge and no user data."""
from check_editor import run_browser

BRIDGE = '''
const largeArt = {id:'a'.repeat(32), name:'Large Art', size:4096};
const largeAnim = {id:'b'.repeat(32), name:'Large Animation', size:4096, frames:2};
const smallAnim = {id:'c'.repeat(32), name:'Regular', size:64, frames:2};
let writes=[], copies=0, thumbs=0;
function fixture(size) {
  const c=document.createElement('canvas'); c.width=c.height=size;
  c.getContext('2d').fillRect(0,0,size,size);
  return {size,layers:[{opacity:100,visible:true,data:c.toDataURL()}]};
}
window.astra={callBackend: async (method,args)=>{
  if(method==='load_appearance') return {settings:{font:'pixel'}};
  if(method==='list_projects') return {projects:[largeArt],activeId:largeArt.id};
  if(method==='list_animations') return {animations:[smallAnim,largeAnim]};
  if(method==='gallery_thumbnail') {thumbs++;return {dataUrl:fixture(96).layers[0].data};}
  if(method==='gallery_copy') {
    copies++;
    if(args.kind==='project')return {project:{...fixture(512),name:'Copy'}};
    return {animation:{name:'Copy',size:512,format:'custom',frames:[fixture(512),fixture(512)]}};
  }
  if(method==='load_animation' && args.id===smallAnim.id)return {animation:{...smallAnim,format:2,frames:[fixture(64),fixture(64)]}};
  if(method.startsWith('save_') || method==='load_project') {writes.push(method);throw Error('unexpected '+method);}
  return {settings:null};
}};
'''

TEST = '''
window.addEventListener('load',async()=>{
  let failure='',opened=[];
  const el=id=>document.getElementById(id);
  const until=async(label,fn)=>{for(let i=0;i<1500;i++){if(fn())return;await new Promise(r=>setTimeout(r,10));}throw Error(label+' '+el('gallery-message').textContent+' '+el('status').textContent);};
  const gallery=async()=>{el('tab-gallery').click(); await until('gallery',()=>!el('gallery-page').hidden && document.querySelectorAll('.animation-open-button').length===2 && document.querySelector('.project-tile'));};
  try {
    await artStartup;
    const load=window.animationEditor.loadSavedAnimation;
    window.animationEditor.loadSavedAnimation=async a=>{await load(a);opened.push([a.id,a.size]);};
    el('tab-animation').click();
    await until('direct',()=>el('tab-animation').classList.contains('active'));
    await gallery();
    await until('thumbnail',()=>document.querySelector('.project-tile canvas').getContext('2d').getImageData(1,1,1,1).data[3]);
    document.querySelector('.animation-open-button').click();
    await until('regular animation',()=>opened.length===1);
    if(opened[0][0]!==smallAnim.id) throw Error('regular id');
    await gallery();
    document.querySelectorAll('.animation-open-button')[1].click();
    document.querySelector('dialog[open] button').click();
    await until('cancel',()=>!document.querySelectorAll('.animation-open-button')[1].disabled);
    if(copies)throw Error('cancelled copy');
    document.querySelectorAll('.animation-open-button')[1].click();
    document.querySelector('dialog[open] button:last-child').click();
    await until('large animation',()=>opened.length===2);
    if(opened[1][0]===largeAnim.id || opened[1][1]!==512)throw Error('copy id');
    await gallery();
    document.querySelector('.project-tile').click();
    document.querySelector('dialog[open] button:last-child').click();
    el('tab-art').click();
    await until('cancel stale request',()=>!document.querySelector('dialog[open]') && !document.querySelector('.project-tile').disabled);
    await new Promise(resolve=>setTimeout(resolve,100));
    if(canvas.width!==64)throw Error('stale art');
    await gallery();
    document.querySelector('.project-tile').click();
    document.querySelector('dialog[open] button:last-child').click();
    await until('large art',()=>el('tab-art').classList.contains('active') && canvas.width===512);
    if(projectId===largeArt.id || writes.length || copies!==2)throw Error('unsafe save');
  } catch(e){failure=e.message;}
  document.body.textContent='AUDIT '+JSON.stringify({failure,writes,copies,thumbs,opened:opened.length});
});
'''

if __name__ == '__main__':
    if run_browser(BRIDGE, TEST)['failure']:
        raise SystemExit(1)
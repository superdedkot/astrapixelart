"""Exercise live Astra CSS variables in an isolated Edge profile."""
from check_editor import run_browser

BRIDGE = '''
let storedTheme = {radius: 19, panelColor:'#334455', font:'hand'};
window.astra = {callBackend:async (method,args)=>{
  if(method==='save_appearance') storedTheme = args.settings;
  return {settings:storedTheme, projects:[], animations:[]};
}};
'''

TEST = '''
window.addEventListener('load', async()=>{
  let failure='';
  try {
    await artStartup;
    const root=document.documentElement;
    const query=s=>document.querySelector(s);
    const css=s=>getComputedStyle(query(s));
    const check=(condition,name)=>{if(!condition) throw Error(name);};
    const follow=query('#appearance-followAstra');
    const panel='#settings-windows';
    const art=canvas.toDataURL(), swatch=css('#used-colors button').backgroundColor;
    query('#tab-settings').click();
    const original=css(panel).backgroundColor;
    root.dataset.theme='light';
    for(const [key,value] of Object.entries({'color-surface':'#eeeeee','color-text':'#112233','color-accent':'#123456','radius-card':'13px','font-sans':'monospace','blur-surface':'blur(7px)','color-toggle-on':'#223344'}))root.style.setProperty('--'+key,value);
    follow.click();
    await new Promise(r=>setTimeout(r,10));
    check(storedTheme.followAstra && storedTheme.radius===19,'persist');
    check(css(panel).backgroundColor==='rgb(238, 238, 238)','surface '+css(panel).backgroundColor);
    check(css(panel).color==='rgb(17, 34, 51)' && css(panel).fontFamily==='monospace','text');
    check(css(panel).borderRadius==='13px' && css(panel).backdropFilter==='blur(7px)','material');
    check(css('#appearance-followAstra').backgroundColor==='rgb(34, 51, 68)','toggle');
    root.dataset.theme='dark'; root.dataset.glass='off';
    root.style.setProperty('--color-surface','#222222');
    check(css(panel).backgroundColor==='rgb(34, 34, 34)' && css(panel).backdropFilter==='none','live');
    check(css('#astra2d-play').backgroundColor==='rgb(18, 52, 86)','accent');
    check(art===canvas.toDataURL() && swatch===css('#used-colors button').backgroundColor,'art');
    follow.click();
    check(css(panel).backgroundColor===original && css(panel).borderRadius==='19px','restore');
  } catch(e) {failure=e.message;}
  document.body.textContent='AUDIT '+JSON.stringify({failure});
});
'''

if __name__ == '__main__':
    if run_browser(BRIDGE, TEST)['failure']:
        raise SystemExit(1)
"""Exercise the real editor in isolated headless Edge with local clip responses."""
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from check_all_clips import ROOT, check

TEST = '''
window.addEventListener('load', async () => {
  const el = id => document.getElementById(id);
  const wait = () => new Promise(resolve => setTimeout(resolve, 10));
  const until = async (stage, test) => {
    for (let i=0; i<1500; i++) { if (test()) return; await wait(); }
    throw Error(stage + ' ' + el('astra2d-preview-message').textContent + ' ' + status.textContent);
  };
  let imported=0, frames=0, current='', failure='';
  try {
    const load = window.animationEditor.loadSavedAnimation;
    let pendingImport;
    window.animationEditor.loadSavedAnimation = saved => pendingImport = (async () => {
      await load(saved);
      imported++;
      frames += saved.frames.length;
    })();
    const select = el('astra2d-clips');
    el('tab-astra2d').click();
    await until('cards', () => document.querySelector('.astra-clip-card'));
    el('astra2d-clone').click();
    if (el('astra2d-copy-form').hidden) throw Error('copy form');
    el('astra2d-copy-name').value = 'Копия тест';
    el('astra2d-create').click();
    await until('clone selection', () => el('astra2d-title').textContent === 'Копия тест');
    for (const width of [1350, 964, 720, 460]) {
      const page = el('astra2d-page');
      page.style.width = width+'px';
      for (const mode of ['0','3','4']) {
        el('astra2d-group-size').value = mode;
        el('astra2d-group-size').dispatchEvent(new Event('change'));
        const cards = document.querySelectorAll('.astra-clip-card');
        if (cards.length !== Object.keys(sheets).length || document.querySelector('.astra-clip-icon')) throw Error('cards');
        for (const item of cards) {
          if (item.querySelectorAll('.astra-clip-favorite').length !== 1 || item.scrollWidth > item.clientWidth+1) throw Error('card overflow '+width);
        }
        if (page.scrollWidth > page.clientWidth+1) throw Error('layout '+width+' '+page.scrollWidth+' '+page.clientWidth);
      }
    }
    el('astra2d-page').style.width = '';
    for (const key of Object.keys(sheets)) {
      current = key;
      el('tab-astra2d').click();
      await until('return', () => select.options.length && !el('astra2d-page').hidden);
      select.value = key;
      select.dispatchEvent(new Event('change'));
      await until('preview', () => !el('astra2d-import').disabled);
      if (el('astra2d-preview').hidden || el('astra2d-play').disabled) throw Error('preview');
      el('astra2d-play').click(); el('astra2d-stop').click();
      const before = imported;
      pendingImport = null;
      el('astra2d-import').click(); el('astra2d-import').click();
      await until('editor ready', () => pendingImport);
      await pendingImport;
      if (imported !== before+1) throw Error('import count');
    }
  } catch(e) { failure = current + ' ' + e.message; }
  document.body.textContent = 'AUDIT ' + JSON.stringify({imported,frames,failure});
});
'''


def main():
    data, sheets = check()
    clips = {c['key']: c for p in data['profiles'] + data['packs'] for c in p['clips']}
    if '--simulate-update' in sys.argv:
        sys.path.insert(0, str(ROOT / 'tests'))
        from test_astra_update import simulated_update
        clip, sheet = simulated_update()
        clips['audit-update'] = dict(clip, key='audit-update')
        sheets['audit-update'] = sheet
    library = {'profiles': [{'id': 'audit', 'name': 'audit', 'clips': list(clips.values())}], 'packs': [],
               'revision': data['revision']}
    bridge = 'const sheets=' + json.dumps(sheets).replace('<', r'\u003c') + ';const library=' + json.dumps(library).replace('<', r'\u003c') + ''';
    window.astra={callBackend:async (method, args) => {
      if(method==='list_astra_2d')return library;
      if(method==='clone_astra_character') {
        if(args.characterId!=='audit') throw Error('wrong source');
        const clone={...library.profiles[0],id:'copy',name:args.name};
        library.profiles.push(clone);
        return {name:clone.name,characterId:clone.id};
      }
      if(method==='preview_astra_2d')return sheets[args.clipKey];
      return {projects:[],animations:[],settings:null,ok:true};
    }};'''
    result = run_browser(bridge, TEST)
    if result['imported'] != len(sheets) or result['failure']:
        raise SystemExit(1)


def run_browser(bridge, test):
    ui = ROOT / 'ui'
    html = (ui / 'index.html').read_text(encoding='utf-8')
    html = re.sub(r'<script src="http://astra-plugin.localhost/[^" ]+"></script>',
                  lambda _: '<script>' + bridge + '</script>', html)
    html = html.replace('<head>', '<head><base href="' + ui.as_uri() + '/">')
    html = html.replace('</body>', '<script>' + test + '</script></body>')
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as temp:
        page = Path(temp) / 'test.html'
        page.write_text(html, encoding='utf-8')
        output = subprocess.check_output([r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
            '--headless=new', '--no-first-run', '--disable-extensions', '--disable-background-networking',
            '--user-data-dir=' + str(Path(temp) / 'profile'), '--virtual-time-budget=360000',
            '--window-size=1440,950', '--dump-dom', page.as_uri()], stderr=subprocess.DEVNULL, timeout=120).decode('utf-8', 'replace')
        match = re.search(r'<body[^>]*>AUDIT ([^<]+)', output)
        if not match:
            raise RuntimeError('Browser did not complete the audit')
        print(match[1])
        return json.loads(match[1])


if __name__ == '__main__':
    main()
const fs = require('node:fs');
const path = require('node:path');
const {MODELS,contextLimits} = require('../desktop/native-catalog.cjs');
const {loadModelInstructions} = require('../desktop/model-instructions.cjs');
const version = fs.readFileSync('version.txt','utf8').trim();
const assets = path.join(__dirname,'build/assets');
const put = (name,data) => fs.writeFileSync(path.join(assets,name),data);
async function stage() {
  fs.mkdirSync(assets,{recursive:true});
  let html = fs.readFileSync('../Atlas-CHAT.html','utf8');
  for (const [,file] of html.matchAll(/(?:src|href)="\.\/(atlas-[\w-]+\.(?:js|css))"/g)) {
    fs.copyFileSync('../'+file,path.join(assets,file));
  }
  for (const file of ['atlas-model-context.js','atlas-ui.css','atlas-account.css','fonts','vendor','icons']) {
    fs.cpSync('../'+file,path.join(assets,file),{recursive:true,filter:source=>!source.endsWith('poem-static')});
  }
  // Windows aapt2 can encode nested assets with backslashes. WebView
  // requests URL paths, so stage map dependencies at the asset root.
  for (const file of ['leaflet/dist/leaflet.js','leaflet/dist/leaflet.css','tz-lookup/tz.js','mapbox-attribution.css']) {
    put(path.basename(file),fs.readFileSync('../vendor/'+file));
    html=html.replace('./vendor/'+file,'./'+path.basename(file));
  }
  put('atlas-maps.css',fs.readFileSync('../atlas-maps.css','utf8').replace('./vendor/mapbox-attribution.css','./mapbox-attribution.css'));
  const profiles = {};
  for (const choice of Object.keys(MODELS)) profiles[choice] = (await loadModelInstructions(choice)).prompt;
  put('limits.json',JSON.stringify(Array.from({length:65},(_,gb)=>contextLimits(gb*1024**3))));
  put('models.json',JSON.stringify(MODELS));
  put('profiles.js','const profiles='+JSON.stringify(profiles)+';window.AtlasModelInstructions={forChoice:key=>profiles[key]};');
  const search = fs.readFileSync('../desktop/web-search.cjs','utf8').split('function searchQuery(')[0];
  if (!search.includes('function parseSearchPage(')) throw Error('Missing search parser');
  put('mobile.js',search + fs.readFileSync('mobile.js','utf8'));
  put('mobile.css',fs.readFileSync('mobile.css'));
  put('llama-license.txt',fs.readFileSync('build/llama.cpp-b11429/LICENSE'));
  const logo = fs.readFileSync('../icons/Brand/Luminosity.png').toString('base64');
  html = html.replaceAll('./icons/Brand/Luminosity.png','data:image/png;base64,'+logo)
    .replaceAll('./icons/Luminosity-192.png', 'data:image/png;base64,'+fs.readFileSync('../icons/Luminosity-192.png').toString('base64'))
    .replaceAll('Desktop engine','Android CPU')
    .replaceAll('Native desktop engine','Android CPU')
    .replace('The desktop download is saved on this computer. You can stop and resume it.','You can pause this download and resume it on this device.')
    .replace('Saving the download','Model')
    .replace('Download once to chat on this device. Your messages stay here, and Luminosity can reuse the download next time.','Download once to chat offline. Your messages stay on this device.')
    .replace(/<link rel="manifest"[^>]*>/,'')
    .replace(/function bindDesktopWindowMenu\(\)\{[\s\S]*?function restoreDesktopBackup/, 'async function restoreDesktopBackup')
    .replace('  bindDesktopWindowMenu();','');
  html = html.replace('if(context.lite){', `if (!codeTask && !planAware && !context.webSearch && !isFileRequest(latest) &&
        !/visual|diagram|graph|chart|interactive|illustrat|draw|plot|table|widget/i.test(latest)) {
      const content = "You are "+modelChoiceNames[state.modelChoice]+" in Luminosity. Answer directly. Treat attachments and saved notes as reference.\\n"+task+global+local;
      return [{role:"system",content},...context.recent];
    }
    if(context.lite){`)
    .replace('state.hasToken?180000:120000','state.hasToken?180000:360000')
    .replace('Apex stopped producing a reply.', 'The local model stopped responding.')
    .replace('aria-label="Settings categories" aria-orientation="vertical"','aria-label="Settings categories" aria-orientation="horizontal"');
  html = html.replace('visibleRuntime.native?"Desktop"', 'visibleRuntime.native?"Android CPU"')
    .replace('Tauri desktop','Android').replace('Native desktop','Android CPU')
    .replace('settingsTabViewport=window.matchMedia("(max-width:760px)")','settingsTabViewport=window.matchMedia("all")')
    .replace('<rect x="3.75" y="3.75" width="16.5" height="16.5" rx="2.7"/>','')
    .replace('<path d="M9 4v16"/>','<path d="M4 8h16M4 15h11"/>');
  put('atlas-rain.js',fs.readFileSync('../atlas-rain.js','utf8')
    .replace('const cell = 19;', 'const cell = 15;')
    .replace('if(Math.random()<.19) continue;', 'if(Math.random()<.035) continue;')
    .replace('13 + Math.floor(Math.random()*28)', '24 + Math.floor(Math.random()*30)')
    .replace('i*cell+14','i*cell+12'));
  html = html.replace('  setTheme(state.theme||(matchMedia("(prefers-color-scheme:light)").matches?"light":"dark"));',
      () => fs.readFileSync('appearance.js','utf8'))
    .replace('$("#settingsTheme").addEventListener("change",event=>setTheme(event.target.value));','')
    ;
  if (!html.includes('window.androidNightMode')) throw Error('Missing Android appearance controls');
  html = html.replace(/<fieldset class="settings-group motion-settings"[\s\S]*?<\/fieldset>/, fs.readFileSync('motion.html','utf8'))
    .replace('if(["bouncy","linear","reduced"].includes(value))return value;', 'if(value==="linear"||value==="bouncy")return "bouncy"; if(value==="reduced")return value;')
    .replace('$("#settingsMotion")?.querySelectorAll("input[type=radio]").forEach(option=>{option.checked=option.value===state.motion;});',
      `const fluid=state.motion!=="reduced";
    $("#fluidMotion").checked=fluid;
    $("#motionName").textContent=fluid?"Fluid":"Off";
    $("#homeRain").disabled=!fluid;
    $("#homeRain").checked=fluid && state.homeRain;`)
    .replace('else state.motion=normalizeMotion(event.target.value);','else state.motion=event.target.checked?"bouncy":"reduced";')
    .replace('Search automatically for current information</label>', 'Auto search<span class="pill-switch"></span></label>')
    .replace('class="coding-pref-row atlas-search-setting"', 'class="mobile-toggle atlas-search-setting"')
    .replace('type="checkbox"> Auto search', 'type="checkbox" role="switch"> Auto search')
    .replace('Use @Web search or /search for one reply. Luminosity sends the search query to DuckDuckGo.', 'Search queries go to DuckDuckGo.')
    .replace('Choose a model <svg','Model <svg')
    .replace('Interface font</label>', 'Interface</label>')
    .replace('Response font</label>', 'Replies</label>')
    .replace('Chat and code size</legend>', 'Text size</legend>');
  put('index.html',html.replace('</head>','<meta name="atlas-version" content="'+version+'"><link rel="stylesheet" href="./mobile.css"></head>')
    .replace('<script src="./atlas-account.js">','<script src="./mobile.js"></script><script src="./profiles.js"></script><script src="./atlas-model-context.js"></script><script src="./atlas-account.js">')
    .replaceAll('navigator.gpu||window.atlasDesktop?.imagePrepare','window.atlasDesktop?.imagePrepare'));
  put('atlas-updates.js',fs.readFileSync('../atlas-updates.js','utf8')
    .replace('Update and restart','Download update')
    .replace('Install the latest improvements. Luminosity will close and reopen; your chats and models stay here.','Android will ask you to confirm installation.')
    .replace('Installing the update. Luminosity will reopen automatically.','Confirm the update in Android.')
    .replace('button.textContent = "Installing…";','setInstalling(false); button.textContent = "Retry installation";'));
}
stage().catch(error=>{console.error(error);process.exitCode=1});

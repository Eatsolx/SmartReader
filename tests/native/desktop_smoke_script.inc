// A C++ raw string literal: no runtime script-file access in the native test.
R"JS(
(() => {
  const errors = [];
  const post = (data) => window.webkit.messageHandlers.desktopSmoke.postMessage(data);
  window.addEventListener('error', e => { errors.push(e.message); post({stage:'page-error', error:e.message}); });
  window.addEventListener('unhandledrejection', e => { errors.push(String(e.reason)); post({stage:'rejection', error:String(e.reason)}); });
  window.desktopSmokeFinish = (ok, reason) => post({ok, reason, errors, url:location.href,
    alert:document.querySelector('[role=alert]')?.textContent,
    loading:document.querySelector('[role=status]')?.textContent,
    pages:document.querySelectorAll('.pdf-page').length,
    currentPage:document.querySelector('input[aria-label="页码"]')?.value,
    scrollTop:document.querySelector('.reader-scroll')?.scrollTop,
    selectedThumbnail:document.querySelector('.thumbnail[aria-current=page]')?.getAttribute('aria-label'),
    canvases:[...document.querySelectorAll('canvas')].filter(c=>c.width>0).length,
    background:getComputedStyle(document.body).backgroundColor});
  const wait = async (check, label) => {
    const until = Date.now()+20000;
    while (!check()) {
      if (Date.now()>until) throw Error('Timed out: '+label);
      await new Promise(resolve=>setTimeout(resolve,40));
    }
  };
  void (async () => {
    if (window.noteSmoke) {
      const content = () => document.querySelector('.cm-content');
      await wait(()=>content()?.textContent.includes('中文原文'),'native Markdown opened');
      if (window.noteSmoke === 'note-edit') {
        content().focus();
        document.execCommand('insertText',false,'补充段落。');
        await wait(()=>content().textContent.includes('补充段落。'),'native editing');
        [...document.querySelectorAll('.note-tools button')].find(b=>b.textContent==='源码').click();
        await wait(()=>document.querySelector('.note-tools').textContent.includes('即时预览'),'source mode');
        const rows=async()=>window.__TAURI_INTERNALS__.invoke('ai_list',{kind:'notes'});
        const end=Date.now()+7000;
        while(!(await rows()).some(n=>n.original.includes('补充段落。') && n.source)){
          if(Date.now()>end)throw Error('Markdown autosave failed');
          await new Promise(r=>setTimeout(r,80));
        }
      }else{
        await wait(()=>content().textContent.includes('补充段落。')&&document.querySelector('.note-tools').textContent.includes('即时预览'),'restored Markdown state');
        [...document.querySelectorAll('.note-tools button')].find(b=>b.textContent==='即时预览').click();
        await wait(()=>document.querySelector('.live-block .katex'),'native formula preview');
        document.querySelector('button[aria-label="预览 Markdown"]').click();
        await wait(()=>document.querySelector('.note-preview .katex')&&!content().offsetHeight,'native read-only preview');
        document.querySelector('button[aria-label="返回编辑"]').click();
        await wait(()=>content().offsetHeight&&content().textContent.includes('补充段落。'),'native return to editor');
      }
      window.desktopSmokeFinish(!errors.length,window.noteSmoke);
      return;
    }
    if (!window.desktopSmokeCli) {
      await wait(()=>document.querySelector('.open-document'),'frontend');
      post({stage:'opening-native-picker',url:location.href});
      document.querySelector('.open-document').click();
      await wait(()=>document.querySelector('.open-document')?.disabled,'picker busy state');
      if (window.desktopSmokeCancel) {
        await wait(()=>!document.querySelector('.open-document')?.disabled,'picker cancellation');
        window.desktopSmokeFinish(!document.querySelector('[role=alert]') && !document.querySelector('.pdf-page'), 'native cancellation restores open button');
        return;
      }
    }
    if (window.desktopSmokeCloud === 'cloud-error') {
      await wait(()=>document.querySelector('[role=alert]')?.textContent.includes('无法下载 iCloud 文件'),'cloud offline error');
      window.desktopSmokeFinish(!document.querySelector('[role=status]'), 'provider failure restores UI and explains network error');
      return;
    }
    if (window.desktopSmokeCloud) {
      await wait(()=>document.querySelector('[role=status]')?.textContent.includes('正在下载 iCloud 文件'),'cloud download state');
      post({stage:'cloud-waiting',text:document.querySelector('[role=status]').textContent});
      if (window.desktopSmokeCloud === 'cloud-cancel') {
        [...document.querySelectorAll('button')].find(button=>button.textContent === '取消').click();
        await wait(()=>document.querySelector('.open-document') && !document.querySelector('[role=status]'),'cloud cancellation');
        await new Promise(resolve=>setTimeout(resolve,300));
        window.desktopSmokeFinish(!document.querySelector('.pdf-page') && !document.querySelector('[role=alert]'), 'cancel prevents a late provider completion from opening');
        return;
      }
    }
    await wait(()=>document.querySelector('canvas.ready'),'native PDF render');
    if (!window.probeGlass) await wait(()=>[...document.querySelectorAll('.textLayer')].some(element=>element.textContent.includes('Quiet reading.')),'text layer');
    const canvas=document.querySelector('canvas.ready');
    const pixel=[...canvas.getContext('2d').getImageData(0,0,1,1).data];
    post({stage:'rendered',pixel});
    if (window.expectGlass) {
      await wait(()=>document.querySelector('.preview-scale[data-swift-glass]'),'SwiftUI zoom group');
      post({stage:'glass'});
      await wait(()=>window.validGlass!==undefined,'native glass host');
      if(!window.validGlass) throw Error('SwiftUI glass must cover the viewport and pass through WebKit input');
      if (window.probeGlass) {
        const capture = async name => {
          await new Promise(resolve=>setTimeout(resolve,650));
          window.glassCaptured=false;
          post({stage:'capture-glass',name});
          await wait(()=>window.glassCaptured,'window capture '+name);
        };
        const scroller=document.querySelector('.reader-scroll');
        await capture('first-page');
        for(const pattern of ['red','blue','detail','reference']){
          post({stage:'backdrop',pattern});
          for(const mode of ['regular','clear','solid']){
            document.documentElement.dataset.glass=mode;
            await capture(`behind-${pattern}-${mode}`);
          }
        }
        post({stage:'backdrop'});
        document.documentElement.dataset.glass='regular';
        const bar=document.querySelector('.preview-scale').getBoundingClientRect();
        post({stage:'geometry',x:bar.x,y:bar.y,width:bar.width,height:bar.height});
        scroller.scrollTop=610;
        document.querySelector('.toolbar-zone').classList.add('visible');
        await capture('paper');
        document.documentElement.dataset.glass='clear';
        await capture('clear');
        document.querySelector('button[aria-label="切换外观"]').click();
        await capture('dark');
        const navigationButton=document.querySelector('button[aria-label="切换侧边栏"]');
        if(!document.querySelector('.sidebar')) navigationButton.click();
        await capture('navigation');
        document.querySelector('button[aria-label="打开 AI 对话"]').click();
        await capture('panels');
        document.querySelector('.chat-mode button:last-child').click();
        await capture('agent-dark');
        document.querySelector('button[aria-label="切换外观"]').click();
        document.documentElement.dataset.glass='regular';
        await capture('agent-light');
        if(document.querySelector('.sidebar')) navigationButton.click();
        document.querySelector('button[aria-label="关闭 AI 对话"]').click();
        document.documentElement.dataset.glass='clear';
        await new Promise(resolve=>setTimeout(resolve,800));
        scroller.scrollTop=145;
        const ctx=canvas.getContext('2d'), ratio=canvas.width/canvas.getBoundingClientRect().width;
        // Compare sharp stripes on the page with their tint under the title.
        for(const color of ['#ed3346','#147aff']){
          ctx.fillStyle=color;
          ctx.fillRect(0,0,canvas.width,210*ratio);
          ctx.fillStyle='white';
          for(let x=0;x<canvas.width;x+=24*ratio) ctx.fillRect(x,0,4*ratio,210*ratio);
          await capture(color.slice(1));
          document.documentElement.dataset.glass='regular';
          await capture('regular-'+color.slice(1));
          document.documentElement.dataset.glass='clear';
        }
        window.desktopSmokeFinish(true,'SwiftUI optical probe');
        return;
      }
      const surface = document.querySelector('#app');
      if (document.documentElement.hasAttribute('data-window-backdrop') &&
          getComputedStyle(surface).backgroundColor !== 'rgba(0, 0, 0, 0)') throw Error('WebKit must not tint the native backdrop');
      document.documentElement.dataset.glass='solid';
      await wait(()=>!document.querySelector('[data-swift-glass]'),'solid fallback');
      if (getComputedStyle(surface).backgroundColor !== 'rgb(255, 255, 255)') throw Error('Solid mode must mask the desktop');
      document.documentElement.dataset.glass='clear';
      await wait(()=>document.querySelector('.preview-scale[data-swift-glass]'),'restore clear glass');
    }
    const width = document.querySelector('.pdf-page').clientWidth;
    post({stage:'native-zoom-in'});
    await wait(()=>document.querySelector('.pdf-page').clientWidth > width,'native Cmd+Shift+Plus');
    post({stage:'native-zoom-out'});
    await wait(()=>Math.abs(document.querySelector('.pdf-page').clientWidth-width)<2,'native Cmd+Minus');
    const navigationWasOpen=Boolean(document.querySelector('.sidebar'));
    const toggleNavigation=()=>window.dispatchEvent(new KeyboardEvent('keydown',{key:'D',code:'KeyD',metaKey:true,shiftKey:true,bubbles:true,cancelable:true}));
    toggleNavigation();
    await wait(()=>Boolean(document.querySelector('.sidebar'))!==navigationWasOpen,'native navigation shortcut toggles restored state');
    if(navigationWasOpen)toggleNavigation();
    await wait(()=>document.querySelectorAll('.thumbnail').length===12&&document.querySelector('.thumbnail canvas.ready'),'WK native thumbnail');
    if (document.querySelectorAll('.thumbnail').length !== 12) throw Error('Expected 12 thumbnail entries');
    document.querySelector('.thumbnail[aria-label="转到第 7 页"]').click();
    post({stage:'thumbnail-clicked',page:document.querySelector('input[aria-label="页码"]').value,scroll:document.querySelector('.reader-scroll').scrollTop});
    await wait(()=>document.querySelector('input[aria-label="页码"]').value==='7','thumbnail jump');
    post({stage:'desktop-shortcuts-and-thumbnails',page:7});
    await wait(()=>document.querySelector('[data-page="7"] .textLayer span'),'text after jump');
    let title;
    // The real sidebar can finish a fit-width reflow after the thumbnail jump.
    // Select the current text node, not a detached pre-reflow TextLayer span.
    await wait(()=>{
      const current = document.querySelector('[data-page="7"] .textLayer span');
      if (!current) return false;
      if (title !== current) { title=current; document.getSelection().selectAllChildren(current); }
      return document.querySelector('[data-page="7"] .selection-highlights span');
    },'clipped selection after sidebar relayout');
    const bounds = title.getBoundingClientRect();
    const selected = document.querySelector('[data-page="7"] .selection-highlights span').getBoundingClientRect();
    if (selected.height > bounds.height + 1 || selected.width > bounds.width + 1) throw Error('Selection exceeds positioned PDF text');
    if (!document.getSelection().toString().includes('Quiet reading')) throw Error('DOM selection/copy lost');
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'f',code:'KeyF',metaKey:true,bubbles:true,cancelable:true}));
    await wait(()=>document.querySelector('input[aria-label="查找文档"]'),'search panel');
    const search = document.querySelector('input[aria-label="查找文档"]');
    search.value = 'Quiet reading';
    search.dispatchEvent(new Event('input',{bubbles:true}));
    await wait(()=>document.querySelector('.search-highlights span'),'yellow search geometry');
    const hit = document.querySelector('.search-highlights span');
    if (getComputedStyle(hit).backgroundColor !== 'rgb(255, 223, 101)') throw Error('Search must be yellow');
    const highlighted = hit.getBoundingClientRect();
    title = hit.closest('.pdf-page').querySelector('.textLayer span');
    if (highlighted.height > title.getBoundingClientRect().height + 1) throw Error('Search spills outside line height');
    const paper = hit.closest('.pdf-page'), paperBounds = paper.getBoundingClientRect();
    const bitmap = paper.querySelector('canvas'), sx = bitmap.width/paperBounds.width, sy = bitmap.height/paperBounds.height;
    const pixels = bitmap.getContext('2d').getImageData(Math.floor((highlighted.left-paperBounds.left)*sx),Math.floor((highlighted.top-paperBounds.top)*sy),Math.max(1,Math.floor(highlighted.width*sx)),Math.max(1,Math.floor(highlighted.height*sy))).data;
    let ink = 0;
    for (let index=0;index<pixels.length;index+=4) if (pixels[index]<100 && pixels[index+3]) ink++;
    if (ink<40) throw Error('Search rectangle misses the native canvas ink');
    // Last-word boundaries, independently measured from bitmap pixels. The old
    // "contains some ink" assertion let a 20px horizontal drift pass.
    search.value = 'words.'; search.dispatchEvent(new Event('input',{bubbles:true}));
    const visibleWordHit = () => [...document.querySelectorAll('.search-highlights span')].find(hit=>{
      const line = [...hit.closest('.pdf-page').querySelectorAll('.textLayer span')].find(span=>span.textContent.includes('selectable words.'));
      const rect = hit.getBoundingClientRect();
      return line && rect.top>0 && rect.bottom<innerHeight && Math.abs(rect.top-line.getBoundingClientRect().top)<2;
    });
    await wait(visibleWordHit,'visible last-word search');
    const lastHit = visibleWordHit();
    const lastPaper = lastHit.closest('.pdf-page'), lastOrigin = lastPaper.getBoundingClientRect();
    const lastLine = [...lastPaper.querySelectorAll('.textLayer span')].find(span=>span.textContent.includes('selectable words.'));
    if (lastLine.parentElement.lang !== '') throw Error('Unspecified PDF language inherited Chinese UI language');
    const lastBounds = lastLine.getBoundingClientRect(), lastCanvas = lastPaper.querySelector('canvas');
    const dx = lastCanvas.width/lastOrigin.width, dy = lastCanvas.height/lastOrigin.height;
    const rows = Math.floor(lastBounds.height*dy), linePixels = lastCanvas.getContext('2d').getImageData(0,Math.floor((lastBounds.top-lastOrigin.top)*dy),lastCanvas.width,rows).data;
    const columns = new Uint8Array(lastCanvas.width);
    for (let x=0;x<lastCanvas.width;x++) for (let y=0;y<rows;y++) { const i=(y*lastCanvas.width+x)*4; if (linePixels[i]<100 && linePixels[i+3]) { columns[x]=1; break; } }
    let end=columns.length-1; while (end>0 && !columns[end]) end--;
    let start=end, blank=0;
    for (let x=end;x>=0;x--) { if (columns[x]) { start=x; blank=0; } else if (++blank>=Math.ceil(4*dx)) break; }
    const wordBox=lastHit.getBoundingClientRect(), inkLeft=lastOrigin.left+start/dx, inkRight=lastOrigin.left+(end+1)/dx;
    if (Math.abs(wordBox.left-inkLeft)>=4 || Math.abs(wordBox.right-inkRight)>=4 || Math.abs(lastBounds.right-inkRight)>=4) throw Error('Last-word horizontal text/ink drift');
    post({stage:'last-word-alignment',leftError:wordBox.left-inkLeft,rightError:wordBox.right-inkRight});
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    document.getSelection().removeAllRanges();
    const mouseEvents = [];
    for (const type of ['pointerdown','pointermove','pointerup']) document.addEventListener(type, event=>{
      if (mouseEvents.length<15) mouseEvents.push({type,x:event.clientX,y:event.clientY,target:event.target?.className,trusted:event.isTrusted,buttons:event.buttons});
    }, {capture:true});
    post({stage:'native-line-end-drag',fromX:inkLeft,toX:inkRight+10,y:lastBounds.top+lastBounds.height/2});
    await wait(()=>window.desktopSmokeDragDone,'AppKit line-end drag');
    if (document.getSelection().toString() !== 'words.') throw Error('Native line-end drag selected phantom words: '+document.getSelection().toString()+' events:'+JSON.stringify(mouseEvents));
    post({stage:'native-line-end-selection',text:document.getSelection().toString()});
    document.querySelector('.zoom-label').click();
    await wait(()=>document.querySelector('input[aria-label="缩放百分比"]'),'editable percentage');
    const percent = document.querySelector('input[aria-label="缩放百分比"]');
    percent.value = '137.5'; percent.dispatchEvent(new Event('input',{bubbles:true}));
    percent.closest('form').requestSubmit();
    await wait(()=>Math.abs(document.querySelector('.pdf-page').getBoundingClientRect().width-841.5)<1,'precise zoom');
    document.querySelector('.zoom-label').click();
    await wait(()=>document.querySelector('.zoom-slider'),'zoom slider');
    const slider = document.querySelector('.zoom-slider');
    slider.value = '175'; slider.dispatchEvent(new Event('input',{bubbles:true}));
    await wait(()=>Math.abs(document.querySelector('.pdf-page').getBoundingClientRect().width-1071)<1,'live slider zoom');
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    const scroll = document.querySelector('.reader-scroll');
    const gesture = (type,scale) => { const event=new Event(type,{cancelable:true}); Object.assign(event,{scale,clientX:600,clientY:300}); scroll.dispatchEvent(event); };
    const pinchPage = [...document.querySelectorAll('.pdf-page')].find(page=>{const rect=page.getBoundingClientRect();return rect.top<=300 && rect.bottom>=300;}) || document.querySelector('.pdf-page');
    const pinchBounds = pinchPage.getBoundingClientRect();
    const beforePinch = pinchBounds.width;
    gesture('gesturestart',1); gesture('gesturechange',1.1);
    scroll.dispatchEvent(new WheelEvent('wheel',{ctrlKey:true,deltaY:-20,clientX:600,clientY:300,cancelable:true}));
    await wait(()=>Math.abs(document.querySelector('.pdf-page').getBoundingClientRect().width/beforePinch-1.1)<.002,'native WebKit gesture deduplication');
    const afterPinch = pinchPage.getBoundingClientRect();
    if (Math.abs((600-pinchBounds.left)/pinchBounds.width-(600-afterPinch.left)/afterPinch.width)>.003 || Math.abs((300-pinchBounds.top)/pinchBounds.height-(300-afterPinch.top)/afterPinch.height)>.003) throw Error('Native pinch focal point moved');
    gesture('gestureend',1.1);
    document.querySelector('button[aria-label="切换到深色模式"]').click();
    await wait(()=>document.documentElement.dataset.theme==='dark','dark UI');
    post({stage:'appearance-dark'});
    await wait(()=>window.desktopSmokeNativeAppearance?.theme==='dark','native dark appearance');
    const base = getComputedStyle(document.querySelector('#app')).backgroundColor;
    const material = document.documentElement.hasAttribute('data-window-backdrop');
    const expected = material ? 'rgba(0, 0, 0, 0)' : 'rgb(28, 28, 28)';
    if (!window.desktopSmokeNativeAppearance.matches || base !== expected || (window.expectGlass && !material))
      throw Error('Dark appearance does not match native window: '+base);
    const visibleCanvas = () => [...document.querySelectorAll('.pdf-page canvas.ready')].find(canvas=>{const rect=canvas.getBoundingClientRect();return canvas.width && rect.top<innerHeight && rect.bottom>0;});
    const paperPixel = () => {const canvas=visibleCanvas();return canvas && [...canvas.getContext('2d').getImageData(0,0,1,1).data];};
    await wait(()=>paperPixel()?.join(',')==='30,30,30,255','dark PDF paper');
    const darkCanvas = visibleCanvas(), darkPixels = darkCanvas.getContext('2d').getImageData(0,0,darkCanvas.width,darkCanvas.height).data;
    let lightInk = 0;
    for (let index=0;index<darkPixels.length;index+=4) if(darkPixels[index]>210 && darkPixels[index+1]>210 && darkPixels[index+2]>210) lightInk++;
    if (lightInk<100) throw Error('Dark PDF text is not light');
    await wait(()=>[...document.querySelectorAll('.thumbnail canvas.ready')].some(canvas=>canvas.width && canvas.getContext('2d').getImageData(0,0,1,1).data.join(',')==='30,30,30,255'),'dark thumbnail');
    post({stage:'dark-reading-colors',paper:paperPixel(),lightInk});
    document.querySelector('button[aria-label="切换到浅色模式"]').click();
    post({stage:'appearance-light'});
    await wait(()=>window.desktopSmokeNativeAppearance?.theme==='light','native light appearance');
    if (!window.desktopSmokeNativeAppearance.matches) throw Error('Cannot restore native light appearance');
    await wait(()=>paperPixel()?.join(',')==='255,255,255,255','restored PDF paper');
    if (window.desktopSmokeCli && !window.desktopSmokeAi) {
      const split = async label => {
        document.querySelector('button[aria-label="分屏"]').click();
        const menu = document.querySelector('.split-menu:popover-open');
        [...menu.querySelectorAll('button')].find(b=>b.textContent.includes(label)).click();
        if (label.startsWith('向')) {
          await wait(()=>document.querySelector('.pane-picker'),'choose document in new pane');
          document.querySelector('.pane-picker button').click();
        }
        await wait(()=>document.querySelector('.reading-pane.active canvas.ready'),label);
      };
      await split('向左分屏');
      await wait(()=>document.querySelectorAll('.reading-pane').length===2,'two native PDF views');
      await split('向下分屏');
      await wait(()=>document.querySelectorAll('.reading-pane').length===3,'three native PDF views');
      const field = document.querySelector('input[aria-label="页码"]');
      const original = field.value;
      const sibling = document.querySelectorAll('.reader-scroll')[2];
      const before = sibling.scrollTop;
      const target = original==='3'?'4':'3';
      field.value=target;
      field.dispatchEvent(new Event('change',{bubbles:true}));
      await wait(()=>document.querySelector(`.reading-pane.active [data-page="${target}"] canvas.ready`),'independent native page');
      if(Math.abs(sibling.scrollTop-before)>1) throw Error('Another pane changed pages');
      await split('仅保留当前分屏');
      await wait(()=>document.querySelectorAll('.reading-pane').length===1,'restore single pane');
      post({stage:'native-split-pass',original,target});
    }
    if (window.desktopSmokeAi) {
      const internals=window.__TAURI_INTERNALS__, invoke=(cmd,args)=>internals.invoke(cmd,args);
      if(window.desktopSmokeAiReuse){const previous=await invoke('ai_list',{kind:'conversations'});if(!previous.some(row=>row.id==='native-persist-test')||!previous.some(row=>row.messages?.some(m=>m.text.includes('原生流式回答'))))throw Error('Conversation did not survive native app restart');}
      await invoke('ai_put',{kind:'conversations',id:'native-persist-test',value:{id:'native-persist-test',documentId:'fixture-only',documentName:'持久对话与附件',title:'fixture',messages:[],draft:'本地内容',draftAttachments:[],compactedThrough:0,summary:'',created:Date.now(),updated:Date.now(),providerId:''}});
      const rows=await invoke('ai_list',{kind:'conversations'});
      if(!rows.some(row=>row.id==='native-persist-test'&&row.draft==='本地内容'))throw Error('SQLite persistence failed');
      for(const protocol of ['openai','responses','anthropic','gemini']) {
        const provider={id:'native-test-'+protocol,name:protocol,protocol,baseUrl:window.desktopSmokeAi,model:'fixture-model',vision:true,contextChars:12000,auth:'bearer',hasKey:false};
        await invoke('ai_save_provider',{provider,key:null});
        const models=await invoke('ai_models',{providerId:provider.id});if(models.data?.[0]?.id!=='fixture-model')throw Error('Native model discovery failed');
        const events=[];const channel=internals.transformCallback(raw=>{if(raw.message)events.push(raw.message.data);});
        await invoke('ai_stream',{providerId:provider.id,requestId:'request-'+protocol,body:{model:'fixture-model',stream:true,messages:[{role:'user',content:'native fixture'}]},onEvent:'__CHANNEL__:'+channel});
        await wait(()=>events.some(event=>event.includes('原生流式回答')),'native SSE '+protocol);
        internals.unregisterCallback(channel);
      }
      const slow={id:'native-test-stop',name:'stop',protocol:'openai',baseUrl:window.desktopSmokeAi+'/slow',model:'fixture-model',vision:false,contextChars:12000,auth:'bearer',hasKey:false};await invoke('ai_save_provider',{provider:slow,key:null});
      const events=[];const channel=internals.transformCallback(raw=>{if(raw.message)events.push(raw.message.data);});
      const operation=invoke('ai_stream',{providerId:slow.id,requestId:'cancel-native-test',body:{model:'fixture-model',stream:true},onEvent:'__CHANNEL__:'+channel}).then(()=>false,()=>true);
      await wait(()=>events.length,'first partial before stop');await invoke('ai_cancel',{requestId:'cancel-native-test'});if(!(await operation))throw Error('Native stream did not cancel');internals.unregisterCallback(channel);
      const secretRows=await invoke('ai_list',{kind:'providers'});if(secretRows.some(row=>'key' in row||'apiKey' in row))throw Error('Credential exposed in provider store');
      const clickText=(root,text)=>{const button=[...root.querySelectorAll('button')].find(b=>b.textContent.trim()===text);if(!button)throw Error('Missing native UI button '+text);button.click();};
      document.querySelector('[aria-label="打开 AI 对话"]').click();await wait(()=>document.querySelector('.ai-panel'),'native chat panel');
      if(window.desktopSmokeAiReuse)await wait(()=>document.querySelector('.chat-messages').textContent.includes('原生流式回答'),'restored native history rendered');
      clickText(document.querySelector('.chat-mode'),'对话');
      clickText(document.querySelector('.ai-panel'),'配置模型');await wait(()=>document.querySelector('.settings-dialog[open]'),'native settings');const settings=document.querySelector('.settings-dialog');clickText(settings,'添加服务');
      await wait(()=>settings.querySelector('[aria-label="服务名称"]'),'native provider form');
      const fill=(label,value)=>{const input=settings.querySelector(`[aria-label="${label}"]`);input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));};
      fill('服务名称','native-ui');fill('API 根地址',window.desktopSmokeAi);fill('模型 ID','fixture-model');clickText(settings,'保存服务');await wait(()=>settings.textContent.includes('已保存。'),'native provider save');clickText(settings,'完成 Esc');
      const services=document.querySelector('[aria-label="当前 AI 服务"]'),nativeOption=[...services.options].find(o=>o.textContent.startsWith('native-ui'));services.value=nativeOption.value;services.dispatchEvent(new Event('change',{bubbles:true}));
      const input=document.querySelector('[aria-label="聊天输入"]');input.value='原生文档上下文测试';input.dispatchEvent(new Event('input',{bubbles:true}));await wait(()=>[...document.querySelectorAll('.ai-panel button')].some(b=>b.textContent==='发送'&&!b.disabled),'native send enabled');const beforeMessages=document.querySelectorAll('.chat-message').length;clickText(document.querySelector('.ai-panel'),'发送');
       await wait(()=>document.querySelector('.ai-consent[open]')||document.querySelectorAll('.chat-message').length>beforeMessages,'native consent or new request');if(document.querySelector('.ai-consent[open]'))clickText(document.querySelector('.ai-consent'),'同意并继续');
      await wait(()=>document.querySelectorAll('.chat-message').length>beforeMessages,'new native question persisted');
      await wait(()=>[...document.querySelectorAll('.chat-message')].at(-1)?.textContent.includes('原生流式回答')&&!document.querySelector('.chat-compose').textContent.includes('停止'),'native UI Channel decoder completion');
      const agentButton=[...document.querySelectorAll('.chat-mode button')].find(b=>b.textContent.startsWith('Agent'));agentButton.click();await wait(()=>document.querySelector('.agent-scope'),'native read-only Agent mode');
      input.value='原生 Agent 工具测试';input.dispatchEvent(new Event('input',{bubbles:true}));const beforeAgent=document.querySelectorAll('.chat-message').length;await wait(()=>[...document.querySelectorAll('.chat-compose button')].some(b=>b.textContent==='发送'&&!b.disabled),'native Agent send enabled');clickText(document.querySelector('.chat-compose'),'发送');await wait(()=>document.querySelectorAll('.chat-message').length>beforeAgent,'native Agent message persisted');
      await wait(()=>[...document.querySelectorAll('.chat-message')].at(-1)?.textContent.includes('原生流式回答 · Agent')&&!document.querySelector('.chat-compose').textContent.includes('停止'),'native Agent tool loop completion');
      const tool=[...document.querySelectorAll('.chat-message')].at(-1).querySelector('.agent-tools');if(!tool?.textContent.includes('已完成')||!tool.textContent.includes('Quiet reading. Page 1.'))throw Error('Native Agent did not read the current PDF');
      const pinned=()=>document.querySelector('.thread-title').title.startsWith('已置顶 · ');
      const composer=document.querySelector('[aria-label="聊天输入"]'),wasPinned=pinned();composer.value='/pin';composer.dispatchEvent(new Event('input',{bubbles:true}));await new Promise(resolve=>setTimeout(resolve,50));composer.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,cancelable:true}));await wait(()=>pinned()!==wasPinned,'native slash command pin changed');await new Promise(resolve=>setTimeout(resolve,100));
      const beforeBlank=(await invoke('ai_list',{kind:'conversations'})).length;
      for(let i=0;i<6;i++){document.querySelector('[aria-label="新建对话"]').click();await new Promise(r=>setTimeout(r,20));}
      await new Promise(r=>setTimeout(r,220));
      if((await invoke('ai_list',{kind:'conversations'})).length!==beforeBlank)throw Error('Blank native sessions were persisted');
      const draftInput=document.querySelector('[aria-label="聊天输入"]');draftInput.value='native disposable draft';draftInput.dispatchEvent(new Event('input',{bubbles:true}));await new Promise(r=>setTimeout(r,350));
      const disposable=(await invoke('ai_list',{kind:'conversations'})).find(c=>c.draft==='native disposable draft');if(!disposable)throw Error('Native draft was not saved');
      document.querySelector('[aria-label="会话历史"]').click();await wait(()=>document.querySelector('[aria-label="筛选会话历史"]'),'native history');
      const scope=document.querySelector('[aria-label="筛选会话历史"]');scope.value='drafts';scope.dispatchEvent(new Event('change',{bubbles:true}));await wait(()=>document.querySelector('.history-delete'),'native draft history row');document.querySelector('.history-delete').click();
      await wait(()=>document.querySelector('.delete-conversation[open]'),'native HTML deletion dialog');clickText(document.querySelector('.delete-conversation'),'取消');await wait(()=>!document.querySelector('.delete-conversation'),'native deletion cancelled');if(!document.querySelector('.chat-history'))throw Error('Cancel closed native history');
      document.querySelector('.history-delete').click();await wait(()=>document.querySelector('.delete-conversation[open]'),'native deletion confirmation');clickText(document.querySelector('.delete-conversation'),'删除会话');await wait(()=>!document.querySelector('.delete-conversation'),'native deletion completed');await new Promise(r=>setTimeout(r,300));
      if((await invoke('ai_list',{kind:'conversations'})).some(c=>c.id===disposable.id))throw Error('Deleted native session resurrected');
      post({stage:'native-ai-pass',protocols:4,cancelled:true,persisted:true,agent:true,slash:true,emptySessions:false,directDeletion:true});
    }
    post({stage:'desktop-text-geometry-and-zoom',selectionHeight:selected.height,lineHeight:bounds.height,highlightHeight:highlighted.height,ink});
    window.desktopSmokeFinish(pixel.slice(0,3).every(v=>v===255), 'picker → IPC → worker → canvas');
  })().catch(error=>window.desktopSmokeFinish(false,String(error)));
})();
)JS"

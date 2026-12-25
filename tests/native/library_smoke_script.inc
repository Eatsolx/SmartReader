// Debug-only controlled picker completions; real UI, Rust filesystem and WK/PDF.js.
R"JS(
(() => {
  const config=window.desktopSmokeLibrary,errors=[];
  const post=data=>window.webkit.messageHandlers.desktopSmoke.postMessage(data);
  const invoke=(command,args={})=>window.__TAURI_INTERNALS__.invoke(command,args);
  window.addEventListener('error',e=>errors.push(e.message));
  window.addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
  window.desktopSmokeFinish=(ok,reason,extra={})=>post({ok,reason,errors,reuse:config.reuse,url:location.href,...extra});
  const wait=async(check,label)=>{const until=Date.now()+25000;while(!check()){if(Date.now()>until)throw Error('Timed out: '+label);await new Promise(r=>setTimeout(r,40));}};
  const click=(root,text)=>{const b=[...root.querySelectorAll('button')].find(b=>b.textContent.trim()===text);if(!b||b.disabled)throw Error('Missing/enabled button: '+text);b.click();};
  const aria=(label)=>document.querySelector(`[aria-label="${label}"]`);
  const fill=(label,value)=>{const el=aria(label);if(!el)throw Error('Missing field '+label);el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));};
  const pick=async(path)=>{window.desktopSmokePickerReady=false;post({stage:'library-picker',path});await wait(()=>window.desktopSmokePickerReady,'controlled selection ready');};
   const idle=async()=>{await new Promise(r=>setTimeout(r,50));await wait(()=>document.querySelector('.library-main-actions>button')&&!document.querySelector('.library-main-actions>button').disabled&&!document.querySelector('.library-cancel-preparation')&&!document.querySelector('.metadata-progress'),'library idle with preparation and metadata settled');};
   const launch=async()=>{document.querySelector('.document-tabs .library-tab').click();await wait(()=>!document.querySelector('.library-page').hidden,'library opened');};
  const importMenu=async()=>{click(document.querySelector('.library-main-actions'),'导入');await wait(()=>document.querySelector('.library-import-menu'),'import menu rendered');};
  void(async()=>{
     await wait(()=>document.querySelector('.pdf-page canvas.ready')?.width,'native PDF rendered');
     if(!config.reuse){
       const before=innerWidth;
       await invoke('workspace_panels',{padding:220});await new Promise(r=>setTimeout(r,200));const expanded=innerWidth;
       if(expanded<before-2)throw Error('Opening a native sidebar shrank the window');
       if(screen.availWidth>before+240&&expanded<before+200)throw Error('Native window did not expand into available screen space');
       await invoke('workspace_panels',{padding:0});await new Promise(r=>setTimeout(r,200));
       if(Math.abs(innerWidth-before)>2)throw Error('Native sidebar close did not restore actual added width');
       post({stage:'native-workspace-window',before,expanded,restored:innerWidth});
     }
     await launch();
    if(!config.reuse){
      await wait(()=>[...document.querySelectorAll('button')].some(b=>b.textContent==='选择文档库文件夹…'&&!b.disabled),'first-run library');
      await invoke('plugin:event|emit',{event:'reader-preparation',payload:{requestId:'library-progress-check',phase:'downloading'}});await wait(()=>document.querySelector('.library-cancel-preparation'),'cloud preparation visible inside library');click(document.querySelector('.library-content'),'取消文件准备');await wait(()=>!document.querySelector('.library-cancel-preparation'),'cloud preparation cancellable inside library');
      await pick(config.vaultA);click(document.querySelector('.library-workspace'),'选择文档库文件夹…');await idle();
      await importMenu();click(document.querySelector('.library-import-menu'),'收录当前文档');await idle();
      await wait(()=>document.querySelectorAll('.library-document').length===1,'current document imported');
      document.querySelector('.library-document').click();await wait(()=>aria('文档标题'),'metadata opened');
      aria('新建文件夹').click();await wait(()=>aria('文件夹名称'),'folder form');fill('文件夹名称','研究项目');document.querySelector('.collection-create').requestSubmit();await idle();
      const folderSnapshot=await invoke('library_snapshot',{scan:false}),parentFolder=folderSnapshot.collections.find(c=>c.value.name==='研究项目');if(!parentFolder)throw Error('Parent folder missing');
      aria('新建文件夹').click();await wait(()=>aria('文件夹名称'),'nested folder form');fill('文件夹名称','研究资料');const parentSelect=aria('上级文件夹');parentSelect.value=parentFolder.id;parentSelect.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('.collection-create').requestSubmit();await idle();
      await wait(()=>document.querySelector('.library-metadata fieldset fieldset label'),'collection available');
      fill('文档标题','可迁移阅读资料');fill('文档作者','张三; Ada');fill('文档年份','2026');fill('文档 DOI','10.1234/roundtrip');fill('文档标签','研究, PDF, 研究');fill('文档笔记','第一行笔记\n第二行：保留中文与 Unicode ✓');
       [...document.querySelectorAll('.library-metadata fieldset fieldset label')].find(label=>label.textContent.includes('研究资料')).querySelector('input').click();await wait(()=>document.querySelector('.library-detail header')?.textContent.includes('已保存'),'metadata autosaved');
       fill('文档标题','自动保存后的资料');aria('关闭文档资料').click();await wait(()=>!aria('文档标题'),'detail closed after flushing pending edits');
       if(document.querySelector('.library-confirm[open]'))throw Error('Ordinary metadata navigation unexpectedly asked to discard changes');
       document.querySelector('.library-document').click();await wait(()=>aria('文档标题')?.value==='自动保存后的资料','pending metadata preserved without explicit Save');
      click(document.querySelector('.library-detail-tools'),'移入库回收站');await wait(()=>document.querySelector('.library-confirm[open]'),'trash approval');click(document.querySelector('.library-confirm'),'确认');await idle();
      [...document.querySelectorAll('.library-nav-main button')].find(b=>b.textContent.startsWith('回收站')).click();await wait(()=>document.querySelector('.library-document'),'trash item');document.querySelector('.library-document').click();await wait(()=>document.querySelector('.library-detail-tools')?.textContent.includes('从回收站恢复'),'trash details');click(document.querySelector('.library-detail-tools'),'从回收站恢复');await idle();
      [...document.querySelectorAll('.library-nav-main button')].find(b=>b.textContent.startsWith('全部文档')).click();await wait(()=>document.querySelector('.library-document'),'restored document');
      await importMenu();click(document.querySelector('.library-import-menu'),'收录当前文档');await idle();
      if(!document.querySelector('.library-feedback[role=status]')?.textContent.includes('跳过 1'))throw Error('Duplicate import not reported');
      await pick(config.exportParent);click(document.querySelector('.library-list-footer'),'导出完整文档库…');await idle();
      const notice=document.querySelector('.library-feedback[role=status]')?.textContent||'',packagePath=notice.replace('完整文档库已导出：','');
      if(!packagePath.startsWith(config.exportParent+'/SmartReader-library-'))throw Error('Missing export path: '+notice);
      await pick(config.vaultB);click(document.querySelector('.library-nav footer'),'选择／切换文档库…');await wait(()=>document.querySelector('.library-switcher:popover-open'),'library switcher');click(document.querySelector('.library-switcher'),'选择其他文件夹…');await idle();
      await pick(packagePath);await importMenu();click(document.querySelector('.library-import-menu'),'导入便携文档库…');await idle();await wait(()=>document.querySelectorAll('.library-document').length===1,'package imported');
      document.querySelector('.library-document').click();await wait(()=>aria('文档笔记')?.value.includes('Unicode ✓'),'imported metadata');
       const snapshot=await invoke('library_snapshot',{scan:false});if(snapshot.items.length!==1||snapshot.collections.length!==2||snapshot.items[0].value.tags.join(',')!=='研究,PDF')throw Error('Roundtrip metadata mismatch');const parent=snapshot.collections.find(c=>c.value.name==='研究项目'),child=snapshot.collections.find(c=>c.value.name==='研究资料');if(!parent||child?.value.parent!==parent.id||!snapshot.items[0].value.collections.includes(child.id))throw Error('Nested logical folders did not roundtrip');
       // Actual native file-picker -> trusted opaque registry -> two independent
       // document contexts, not a browser route stub or direct state mutation.
       click(document.querySelector('.document-tabs'),'原件');await wait(()=>document.querySelector('.library-page').hidden,'temporary A activated');aria('打开 AI 对话').click();await wait(()=>aria('聊天输入'),'draft A ready');fill('聊天输入','Native independent A draft');
       await pick(config.otherFile);aria('打开文件').click();await wait(()=>document.querySelector('.textLayer')?.textContent.includes('Other reading.'),'temporary B rendered');await wait(()=>aria('聊天输入')?.value==='','independent B conversation');fill('聊天输入','Native independent B draft');await new Promise(r=>setTimeout(r,300));
       click(document.querySelector('.document-tabs'),'原件');await wait(()=>aria('聊天输入')?.value==='Native independent A draft','A draft restored');click(document.querySelector('.document-tabs'),'另一份');await wait(()=>aria('聊天输入')?.value==='Native independent B draft','B draft restored');
        aria('显示缩略图').click();await wait(()=>document.querySelector('.sidebar'),'B navigation opened');document.querySelector('.reader-scroll').dispatchEvent(new Event('scroll'));await new Promise(r=>setTimeout(r,350));
        const saved=JSON.parse(localStorage.getItem('smartreader-next.workspace.v1'));if(saved.tabs.length<2||!saved.active.startsWith('native:')||!saved.tabs.find(t=>t.key===saved.active)?.sidebar)throw Error('Native tab recovery state missing');
       if(errors.length)throw Error(errors.join('\n'));window.desktopSmokeFinish(true,'native library export/import and UI workflow',{packagePath,snapshot});
    }else{
       await idle();await wait(()=>document.querySelector('.library-document'),'library recovered after process restart');
        await wait(()=>[...document.querySelectorAll('.document-tab button')].some(b=>b.textContent==='另一份'),'native B tab persisted after process restart');click(document.querySelector('.document-tabs'),'另一份');await wait(()=>document.querySelector('.textLayer')?.textContent.includes('Other reading.'),'registered original B reopened after process restart');await wait(()=>document.querySelector('.sidebar'),'B navigation restored after process restart');aria('打开 AI 对话').click();await wait(()=>aria('聊天输入')?.value==='Native independent B draft','native B draft restored after process restart');await launch();await idle();
       document.querySelector('.library-document').click();await wait(()=>aria('文档作者')?.value==='张三; Ada','metadata recovered');
       click(document.querySelector('.library-detail-actions'),'打开阅读');await wait(()=>document.querySelector('.library-page')?.hidden,'library opened PDF');await wait(()=>document.querySelector('.textLayer')?.textContent.includes('Quiet reading.'),'imported PDF rendered');
      await launch();await idle();await pick(config.corruptPackage);await importMenu();click(document.querySelector('.library-import-menu'),'导入便携文档库…');await idle();
      await wait(()=>document.querySelector('.library-content [role=alert]')?.textContent.includes('校验'),'damaged import rejected');
      const snapshot=await invoke('library_snapshot',{scan:false});if(snapshot.items.length!==1||snapshot.collections.length!==2)throw Error('Rejected package changed library');
      if(errors.length)throw Error(errors.join('\n'));window.desktopSmokeFinish(true,'native restart, library-open PDF and corrupt import rejection',{snapshot});
    }
  })().catch(e=>window.desktopSmokeFinish(false,String(e)+'\n'+String(e.stack||'')));
})();
)JS"

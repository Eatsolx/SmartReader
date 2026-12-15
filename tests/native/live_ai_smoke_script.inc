// Explicitly opt-in real-provider test. Only the runner's generated PDF is sent.
R"JS(
(() => {
  const config=window.desktopSmokeLive,errors=[],stream={events:0,textEvents:0,reasoningEvents:0,eventTypes:{}};
  const post=data=>window.webkit.messageHandlers.desktopSmoke.postMessage(data);
  window.addEventListener('error',e=>errors.push(e.message));
  window.addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
  window.desktopSmokeFinish=(ok,reason,extra={})=>post({ok,reason,errors,url:location.href,model:config.model,api:config.url,reuse:config.reuse,stream,...extra});
  const wait=async(check,label,timeout=20000)=>{const until=Date.now()+timeout;while(!check()){const alert=document.querySelector('.chat-compose [role=alert],.settings-dialog [role=alert]');if(alert)throw Error(alert.textContent);if(Date.now()>until)throw Error('Timed out: '+label);await new Promise(resolve=>setTimeout(resolve,50));}};
  const click=(root,text)=>{const button=[...root.querySelectorAll('button')].find(b=>b.textContent.trim()===text);if(!button)throw Error('Missing button: '+text);button.click();};
  const invoke=(cmd,args)=>window.__TAURI_INTERNALS__.invoke(cmd,args);
  void(async()=>{
    await wait(()=>document.querySelector('.pdf-page canvas.ready')?.width,'generated PDF rendered');
    await wait(()=>window.__TAURI_INTERNALS__,'Tauri IPC');
    // Tauri's transformCallback property is deliberately read-only. Observe only
    // this debug window's callback map, preserving the actual production channel.
    const callbacks=window.__TAURI_INTERNALS__.callbacks,set=callbacks.set;
    callbacks.set=function(id,callback){return set.call(this,id,raw=>{const data=raw?.message?.data;if(typeof data==='string'){stream.events++;try{const event=JSON.parse(data),delta=event.choices?.[0]?.delta,type=event.type||event.object||'unknown';stream.eventTypes[type]=(stream.eventTypes[type]||0)+1;if(delta?.content||(event.type==='response.output_text.delta'&&event.delta))stream.textEvents++;if(delta?.reasoning_content)stream.reasoningEvents++;}catch{/* [DONE] */}}return callback(raw);});};
    document.querySelector('[aria-label="打开 AI 对话"]').click();
    await wait(()=>document.querySelector('[aria-label="聊天输入"]'),'chat restored');
    const panel=document.querySelector('.ai-panel');
    if(config.provider){
      const select=document.querySelector('[aria-label="当前 AI 服务"]');
      const id=`oc:${config.provider}:${config.model}`;
      await wait(()=>[...select.options].some(o=>o.value===id),'OpenCode model catalog');
      if(config.reuse&&select.value!==id)throw Error('Selected OpenCode model not restored');
      select.value=id;select.dispatchEvent(new Event('change',{bubbles:true}));
    }
    if(!config.reuse&&!config.provider){
      click(panel,'配置模型');await wait(()=>document.querySelector('.settings-dialog[open]'),'settings');
      const settings=document.querySelector('.settings-dialog');
      const existing=[...settings.querySelectorAll('.provider-chips button')].find(button=>button.textContent.trim()===config.name);
      if(existing)existing.click();else click(settings,'添加服务');await wait(()=>settings.querySelector('[aria-label="服务名称"]'),'provider form');
      const fill=(label,value)=>{const input=settings.querySelector(`[aria-label="${label}"]`);input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));};
      fill('服务名称',config.name);fill('API 根地址',config.url);fill('模型 ID',config.model);
      const protocol=settings.querySelector('[aria-label="API 协议"]');protocol.value='openai';protocol.dispatchEvent(new Event('change',{bubbles:true}));
      const vision=[...settings.querySelectorAll('label')].find(l=>l.textContent.includes('此模型支持图片输入'))?.querySelector('input');
      if(vision&&!vision.checked)vision.click();
      click(settings,'获取模型列表');await wait(()=>settings.querySelector('#provider-models option'),'real model discovery');
      if(![...settings.querySelectorAll('#provider-models option')].some(o=>o.value===config.model))throw Error('Selected model not in discovery response');
      click(settings,'保存服务');await wait(()=>settings.textContent.includes('已保存。'),'provider saved');click(settings,'完成 Esc');
      await wait(()=>[...document.querySelector('[aria-label="当前 AI 服务"]').options].some(o=>o.textContent.startsWith(config.name+' ·')),'provider available');
      const select=document.querySelector('[aria-label="当前 AI 服务"]');select.value=[...select.options].find(o=>o.textContent.startsWith(config.name+' ·')).value;select.dispatchEvent(new Event('change',{bubbles:true}));
       const context=document.querySelector('.source-chip input');if(!context.checked)context.click();
    }else if(config.reuse){
      const rows=await invoke('ai_list',{kind:'conversations'});
      if(!rows.some(c=>c.messages?.some(m=>m.role==='assistant'&&m.status==='done'&&m.text.includes(config.proof))))throw Error('Assistant answer missing after app restart');
      await wait(()=>document.querySelector('.chat-messages').textContent.includes(config.proof),'history visible after restart');
        const context=document.querySelector('.source-chip input');if(context.checked)context.click();
       // Opening the side pane now relayouts the PDF. Wait for its replacement
       // text layer rather than selecting from the just-disposed full-width one.
       await wait(()=>[...document.querySelectorAll('.pdf-page .textLayer span')].some(span=>span.textContent==='A white page. Nothing in the way.'),'quote after PDF relayout');
       const span=[...document.querySelectorAll('.pdf-page .textLayer span')].find(span=>span.textContent==='A white page. Nothing in the way.');
      if(!span)throw Error('Generated quote not available');
      const range=document.createRange();range.selectNodeContents(span);getSelection().removeAllRanges();getSelection().addRange(range);document.dispatchEvent(new Event('pointerup',{bubbles:true}));
       await wait(()=>document.querySelector('.quote-to-chat'),'quote action');click(document.querySelector('.quote-to-chat'),'添加到对话');
      await wait(()=>document.querySelector('.draft-attachments')?.textContent.includes('文档引用'),'quote attached');
      const fileInput=document.querySelector('.chat-compose input[type=file]'),files=new DataTransfer();files.items.add(new File(['Attachment marker: NOTE-42'], 'integration-note.txt',{type:'text/plain'}));fileInput.files=files.files;fileInput.dispatchEvent(new Event('change',{bubbles:true}));
      await wait(()=>document.querySelector('.draft-attachments')?.textContent.includes('integration-note.txt'),'text file attached');
    }
    const question=config.reuse?'请用一行简短回答三项：上一轮读到的 Proof code、附带引用中的完整英文句子、文本附件的 Attachment marker。不要输出其他解释。':'只回答当前文档 Proof code 的值和来源页码，格式为代码 [p.1]。不要输出思考或其他解释。'+(config.provider?'最后另起一行原样输出 $x^2$。':'');
    const input=document.querySelector('[aria-label="聊天输入"]');input.value=question;input.dispatchEvent(new Event('input',{bubbles:true}));
    await wait(()=>[...panel.querySelectorAll('button')].some(b=>b.textContent.trim()==='发送'&&!b.disabled),'send enabled');
    const before=panel.querySelectorAll('.chat-message').length,start=Date.now();click(panel,'发送');
    await wait(()=>document.querySelector('.ai-consent[open]')||panel.querySelectorAll('.chat-message').length>before,'consent or send');
    if(document.querySelector('.ai-consent[open]'))click(document.querySelector('.ai-consent'),'同意并继续');
    await wait(()=>panel.querySelectorAll('.chat-message').length>=before+2,'new real request persisted');
    post({stage:'live-ai-request',phase:config.reuse?'restart-history-quote-file':'document-context',model:config.model});
    await wait(()=>![...panel.querySelectorAll('.chat-compose button')].some(b=>b.textContent.trim()==='停止'), 'real model reply',245000);
    const all=await invoke('ai_list',{kind:'conversations'}),conversation=all.find(c=>c.messages?.some(m=>m.role==='user'&&m.text===question));
    const answer=conversation?.messages?.filter(m=>m.role==='assistant').at(-1);
    if(answer?.status!=='done')throw Error('Real generation failed: '+(answer?.error||answer?.status||'no record'));
    if(!answer.text.includes(config.proof))throw Error('Model failed to read the generated PDF proof: '+answer.text);
    if(!config.reuse&&!answer.text.includes('[p.1]'))throw Error('Model did not cite the supplied page: '+answer.text);
    if(config.reuse&&(!answer.text.includes('A white page. Nothing in the way.')||!answer.text.includes('NOTE-42')))throw Error('Quote/file not reflected in real answer: '+answer.text);
    if(config.provider){
      if(!conversation.remote||!answer.remoteId)throw Error('Missing OpenCode identifiers');
      if(!panel.querySelector('.katex')||!panel.querySelector('.page-citation'))throw Error('Math or citation not rendered');
      if(config.reuse){
        if(conversation.messages.length!==4)throw Error('Expected one continuous two-turn session');
        panel.querySelector('[aria-label="会话操作"]').click();
        await wait(()=>panel.querySelector('.session-menu'),'session actions');
        click(panel.querySelector('.session-menu'),'删除');
        await wait(()=>document.querySelector('.delete-conversation[open]'),'deletion confirmation');
        click(document.querySelector('.delete-conversation'),'删除会话');
        await wait(()=>!document.querySelector('.delete-conversation'),'OpenCode deletion');
      }
    }else if(!stream.textEvents)throw Error('No native streamed text event observed');
    if(errors.length)throw Error('Page errors: '+errors.join('; '));
    window.desktopSmokeFinish(true,config.provider?'OpenCode V2 → KaTeX → SQLite':'Direct API → SSE → SQLite', {answer:answer.text,durationMs:Date.now()-start,coverage:conversation.coverage,conversationId:conversation.id});
  })().catch(error=>window.desktopSmokeFinish(false,String(error)));
})();
)JS"

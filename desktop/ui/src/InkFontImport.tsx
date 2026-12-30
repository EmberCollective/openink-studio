import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { open, ask } from "@tauri-apps/plugin-dialog";
import { ArrowLeft, Check, CheckCheck, ChevronLeft, ChevronRight, FolderOpen, LayoutGrid, Maximize2, Minus, Plus, Redo2, SlidersHorizontal, Square, Undo2 } from "lucide-react";
import { DraftNumberInput } from "./DraftNumberInput";
import Toggle from "./Toggle";
import { screenToCanvas } from "./pointerGeometry";
import { InkConfirm, InkGlyphEditor, InkGlyphView } from "./InkGlyphEditor";
import { inkCanvas, variantError, type InkPackage, type InkVariant } from "./inkfont";
import { clampCrop, emptyImportHistory, glyphPageTransform, neighborhood, recordImport, sourceKey, travelImport, type Bounds, type Candidate, type ImportHistory, type InkImportOptions, type Page, type Result, type Snapshot, type Source } from "./inkfontImportModel";
import "./inkfontImport.css";
export type { InkImportOptions } from "./inkfontImportModel";

const STEPS = ["选择素材", "切字与拟合", "人工校准", "确认入库"] as const;
const STAGE_LABELS: Record<string, string> = {
  rasterize: "加载页面",
  model_load: "加载识别模型",
  ocr: "OCR 识别文字",
  trace: "整页 AutoTrace 拟合",
  split: "按字切分拟合曲线",
  curves: "整理可编辑曲线",
  done: "完成",
};

const STAGE_PROGRESS: Record<string, [number, number]> = {
  rasterize: [0.04, 0.12],
  model_load: [0.12, 0.34],
  ocr: [0.34, 0.56],
  trace: [0.56, 0.74],
  split: [0.74, 0.88],
  curves: [0.88, 0.98],
  done: [1, 1],
};

function singlePageFraction(single: { stage: string; done: number; total: number } | null) {
  if (!single) return 0;
  const [start, end] = STAGE_PROGRESS[single.stage] || [0.1, 0.9];
  if (single.total > 0 && single.stage !== "trace") {
    const ratio = Math.max(0, Math.min(1, single.done / single.total));
    return start + (end - start) * ratio;
  }
  return (start + end) / 2;
}

function StepConnector({ active }: { active: boolean }) {
  return (
    <span className={`ink-step-connector ${active ? "done" : ""}`} aria-hidden="true">
      <span className="ink-step-line" />
    </span>
  );
}

function clampZoom(z: number) {
  return Math.max(0.5, Math.min(4, Number(z.toFixed(2))));
}

function baseName(p: string) {
  return p.split(/[\\/]/).pop() || p;
}

function issueMeta(c: Candidate): { label: string; tone: "ok" | "warn" | "muted" } {
  if (c.excluded) return { label: "已排除", tone: "muted" };
  if (c.confirmed) return { label: "已确认", tone: "ok" };
  if (c.error) return { label: "拟合失败", tone: "warn" };
  if (c.crossing) return { label: `跨框 · ${Math.round(c.confidence * 100)}%`, tone: "warn" };
  if (c.touching) return { label: `触边 · ${Math.round(c.confidence * 100)}%`, tone: "warn" };
  if (c.needs_review) return { label: `待核对 · ${Math.round(c.confidence * 100)}%`, tone: "warn" };
  return { label: `置信度 ${Math.round(c.confidence * 100)}%`, tone: "muted" };
}

export function InkFontImport({pack,onSaved,onCancel,options:initial}: {pack:InkPackage;onSaved:(p:InkPackage)=>void;onCancel:()=>void;options:InkImportOptions}) {
  const [options,setOptions]=useState({...initial,page:1});
  const [path,setPath]=useState(""),[models,setModels]=useState("");
  const [history,setHistory]=useState<ImportHistory>(emptyImportHistory);
  const [selected,setSelected]=useState(""),[step,setStep]=useState(0);
  const [busy,setBusy]=useState(""),[error,setError]=useState("");
  const [page,setPage]=useState<Page|null>(null),[previewBusy,setPreviewBusy]=useState(false);
  const [thumbs,setThumbs]=useState<Record<number,string>>({}),[thumbStart,setThumbStart]=useState(0);
  const [previewMode,setPreviewMode]=useState<"boxes"|"curves"|"overlay">("boxes");
  const [previewZoom,setPreviewZoom]=useState(1);
  const [showSlices,setShowSlices]=useState(false);
  const [confirmReview,setConfirmReview]=useState(false);
  const [editorRevision,setEditorRevision]=useState(0);
  const [,setBatchTick]=useState(0);
  const [pageSelections,setPageSelections]=useState<Record<string,number[]>>({});
  const [progress,setProgress]=useState<{total:number;done:number;failed:number;current:number|null;reused:number}|null>(null);
  const stopBatch=useRef(false);
  const progressToken=useRef(0);
  const refitToken=useRef(0);
  const [singleProgress,setSingleProgress]=useState<{stage:string;done:number;total:number}|null>(null);
  const [elapsed,setElapsed]=useState(0);
  const svg=useRef<SVGSVGElement>(null),loading=useRef(false),selectAllRef=useRef<HTMLInputElement>(null);
  const previewViewportRef=useRef<HTMLDivElement>(null);
  const panState=useRef<{el:HTMLElement;x:number;y:number;left:number;top:number}|null>(null);
  const histories=useRef(new Map<string,ImportHistory>()),pages=useRef(new Map<string,Page>()),thumbnails=useRef(new Map<string,string>());
  const pageHistories=useRef(new Map<string,ImportHistory>());
  const drag=useRef<{pointer:number;x:number;y:number;bounds:Bounds;next:Bounds;candidate:string;corner:boolean;before:Snapshot}|null>(null);
  const source:Source={path,options,models},key=sourceKey(source);
  const snapshot=history.present,result=snapshot?.result,matches=!!snapshot&&sourceKey(snapshot.source)===key;
  const current=result?.candidates.find(c=>c.id===selected);
  const candidates=[...(result?.candidates||[])].sort((a,b)=>Number(!b.confirmed&&b.needs_review)-Number(!a.confirmed&&a.needs_review));
  const confirmed=candidates.filter(c=>c.confirmed&&!c.excluded),locked=!!busy;
  const drafts=new Map([...pageHistories.current].map(([id,h])=>[id,h.present!] as const));
  if(snapshot)drafts.set(JSON.stringify([snapshot.source.path,snapshot.source.options.page]),snapshot);
  const selectedPages=pageSelections[path]||[];
  const includedDrafts=[...drafts.values()].filter(d=>pageSelections[d.source.path]?.includes(d.source.options.page));
  const pending=includedDrafts.flatMap(d=>d.result.candidates.filter(c=>c.confirmed&&!c.excluded));
  const cachedPage=(number:number)=>{const pageSource={path,models,options:{...options,page:number}};return sourceKey(snapshot?.source||source)===sourceKey(pageSource)?history:histories.current.get(sourceKey(pageSource));};
  const batchReady=selectedPages.length>0&&selectedPages.every(number=>!!cachedPage(number)?.present);
  const readyPages=selectedPages.filter(number=>!!cachedPage(number)?.present);
  const allCandidates=readyPages.flatMap(pageNumber=>{
    const snap=pageNumber===options.page&&snapshot?snapshot:cachedPage(pageNumber)?.present;
    return (snap?.result.candidates||[]).map(candidate=>({pageNumber,candidate}));
  }).sort((a,b)=>Number(!b.candidate.confirmed&&b.candidate.needs_review)-Number(!a.candidate.confirmed&&a.candidate.needs_review));
  const allConfirmedCount=allCandidates.filter(item=>item.candidate.confirmed&&!item.candidate.excluded).length;
  const hasPendingCalibration=allCandidates.some(item=>!item.candidate.excluded&&!item.candidate.confirmed);
  const context=current&&result?neighborhood(drag.current?.bounds||current.bounds,result.width,result.height):null;
  const pageKey=JSON.stringify([path,options.page,options.dpi,options.python_path]);
  const totalPages=page?.page_count||0;
  const allSelected=totalPages>0&&selectedPages.length===totalPages;
  const someSelected=selectedPages.length>0&&selectedPages.length<totalPages;

  useEffect(()=>()=>{refitToken.current++;},[]);
  useEffect(()=>{if(selectAllRef.current)selectAllRef.current.indeterminate=someSelected;},[someSelected]);
  useEffect(()=>{if(snapshot){const id=JSON.stringify([snapshot.source.path,snapshot.source.options.page]);histories.current.set(sourceKey(snapshot.source),history);pageHistories.current.set(id,history);}},[history]);
  useEffect(()=>{
    const cached=histories.current.get(key);
    if(cached&&sourceKey(cached.present!.source)!==sourceKey(history.present?.source||source)){
      setHistory(cached);setSelected(cached.present!.result.candidates[0]?.id||"");setEditorRevision(n=>n+1);
    }
  },[key]);
  useEffect(()=>{
    if(!path||step>1)return;
    let canceled=false;
    const initializeSelection=(count:number)=>setPageSelections(old=>old[path]!==undefined?old:{...old,[path]:Array.from({length:count},(_,i)=>i+1)});
    const cached=pages.current.get(pageKey);
    if(cached){setPage(cached);initializeSelection(cached.page_count);setPreviewBusy(false);return;}
    setPreviewBusy(true);setPage(null);setError("");
    void invoke<Page>("inkfont_preview_page",{path,options}).then(next=>{pages.current.set(pageKey,next);if(!canceled){setPage(next);initializeSelection(next.page_count);}})
      .catch(e=>{if(!canceled)setError(String(e));}).finally(()=>{if(!canceled)setPreviewBusy(false);});
    return()=>{canceled=true;};
  },[pageKey,step>1]);
  useEffect(()=>{setThumbs({});setThumbStart(0);setPreviewZoom(1);},[path,options.python_path]);
  useEffect(()=>{setShowSlices(false);setConfirmReview(false);},[step]);
  useEffect(()=>{
    const el=previewViewportRef.current;
    if(!el)return;
    const onWheel=(e:globalThis.WheelEvent)=>{
      if(!e.ctrlKey&&!e.metaKey)return;
      e.preventDefault();
      setPreviewZoom(z=>clampZoom(z*(e.deltaY<0?1.15:1/1.15)));
    };
    el.addEventListener("wheel",onWheel,{passive:false});
    return()=>el.removeEventListener("wheel",onWheel);
  },[step,showSlices,!!page,!!result]);
  useEffect(()=>{if(!locked||progress?.current==null)return;const started=Date.now();setElapsed(0);const timer=window.setInterval(()=>setElapsed(Math.floor((Date.now()-started)/1000)),1000);return()=>window.clearInterval(timer);},[locked,progress?.current]);
  useEffect(()=>{
    if(!path||!page||step!==0)return;
    let canceled=false;
    void(async()=>{
      for(let number=thumbStart+1;number<=Math.min(page.page_count,thumbStart+12);number++){
        const thumbKey=JSON.stringify([path,number,options.python_path]);
        let image=thumbnails.current.get(thumbKey);
        if(!image){try{const p=await invoke<Page>("inkfont_preview_page",{path,options:{...options,page:number,dpi:72}});image=p.image_data_url;thumbnails.current.set(thumbKey,image);}catch{/* The full-page preview reports errors when this page is selected. */}}
        if(canceled)return;
        if(image)setThumbs(old=>({...old,[number]:image!}));
      }
    })();return()=>{canceled=true;};
  },[path,page?.page_count,thumbStart,options.python_path,step===0]);

  function commit(next:Snapshot){setHistory(h=>recordImport(h,next));}
  function update(id:string,patch:Partial<Candidate>,record=true){setHistory(h=>{
    if(!h.present)return h;
    const next={...h.present,result:{...h.present.result,candidates:h.present.result.candidates.map(c=>c.id===id?{...c,...patch}:c)}};
    return record?recordImport(h,next):{...h,present:next};
  });}
  function restoreSource(s:Source){setPath(s.path);setOptions({...s.options});setModels(s.models);setThumbStart(Math.floor((s.options.page-1)/12)*12);}
  function travel(redo=false){
    if(locked||drag.current)return;
    const next=travelImport(history,redo);if(next===history)return;
    setHistory(next);setError("");restoreSource(next.present!.source);
    if(!next.present!.result.candidates.some(c=>c.id===selected))setSelected(next.present!.result.candidates[0]?.id||"");
    setEditorRevision(n=>n+1);
  }
  async function run(label:string,fn:()=>Promise<void>){if(loading.current)return;loading.current=true;setBusy(label);setError("");try{await fn();}catch(e){setError(String(e));}finally{loading.current=false;setBusy("");}}
  async function leave(){if(!result||await ask("退出将丢弃本次尚未入库的校准结果。",{title:"退出导入",kind:"warning"}))onCancel();}
  function navigate(next:number){if(!locked&&(next<2||matches&&selectedPages.includes(options.page)))setStep(next);}
  function flip(number:number){
    const clamped=Math.max(1,Math.min(page?.page_count||number,number));
    setOptions(o=>({...o,page:clamped}));
    setThumbStart(Math.floor((clamped-1)/12)*12);
  }
  function togglePage(number:number){setPageSelections(old=>({...old,[path]:(old[path]||[]).includes(number)?old[path].filter(n=>n!==number):[...(old[path]||[]),number].sort((a,b)=>a-b)}));}
  function toggleAllPages(){
    if(!page)return;
    setPageSelections(old=>({...old,[path]:allSelected?[]:Array.from({length:page.page_count},(_,i)=>i+1)}));
  }
  function showProcessedPage(number:number,candidateId?:string){
    const cached=cachedPage(number);if(!cached?.present)return;
    if(snapshot){
      const id=JSON.stringify([snapshot.source.path,snapshot.source.options.page]);
      histories.current.set(sourceKey(snapshot.source),history);
      pageHistories.current.set(id,history);
    }
    setHistory(cached);
    setSelected(candidateId||cached.present.result.candidates[0]?.id||"");
    setEditorRevision(n=>n+1);
    flip(number);
  }
  function selectCandidate(pageNumber:number,candidateId:string){
    if(locked)return;
    if(pageNumber===options.page){setSelected(candidateId);return;}
    showProcessedPage(pageNumber,candidateId);
  }
  function confirmAllHighConfidence(){
    let currentNext:ImportHistory|null=null;
    for(const pageNumber of readyPages){
      const h=pageNumber===options.page?history:cachedPage(pageNumber);
      const snap=h?.present;if(!h||!snap)continue;
      let changed=false;
      const nextCandidates=snap.result.candidates.map(c=>{
        if(!c.confirmed&&!c.excluded&&!c.needs_review&&!c.dirty&&!c.error&&!variantError(c)){changed=true;return {...c,confirmed:true};}
        return c;
      });
      if(!changed)continue;
      const nextH=recordImport(h,{...snap,result:{...snap.result,candidates:nextCandidates}});
      histories.current.set(sourceKey(snap.source),nextH);
      pageHistories.current.set(JSON.stringify([snap.source.path,snap.source.options.page]),nextH);
      if(pageNumber===options.page)currentNext=nextH;
    }
    if(currentNext)setHistory(currentNext);
    setBatchTick(n=>n+1);
  }
  function confirmAndNext(){
    if(!current||!snapshot)return;
    const nextItem=allCandidates.find(item=>!(item.pageNumber===options.page&&item.candidate.id===current.id)&&!item.candidate.confirmed&&!item.candidate.excluded);
    if(!nextItem||nextItem.pageNumber===options.page){
      update(current.id,{confirmed:true,excluded:false});
      if(nextItem)setSelected(nextItem.candidate.id);
      return;
    }
    const updatedSnap:Snapshot={...snapshot,result:{...snapshot.result,candidates:snapshot.result.candidates.map(c=>c.id===current.id?{...c,confirmed:true,excluded:false}:c)}};
    const nextCurrentH=recordImport(history,updatedSnap);
    histories.current.set(sourceKey(updatedSnap.source),nextCurrentH);
    pageHistories.current.set(JSON.stringify([updatedSnap.source.path,updatedSnap.source.options.page]),nextCurrentH);
    const targetH=cachedPage(nextItem.pageNumber);
    if(targetH?.present){
      setHistory(targetH);
      setSelected(nextItem.candidate.id);
      setEditorRevision(n=>n+1);
      flip(nextItem.pageNumber);
    }
    setBatchTick(n=>n+1);
  }
  function cancelDrag(){const before=drag.current?.before;if(before)setHistory(h=>({...h,present:before}));drag.current=null;}
  function bounds(next:Bounds,record=true){
    if(loading.current||!current||!result||!snapshot)return;
    const value=clampCrop(next,result.width,result.height);if(value.every((v,i)=>v===current.bounds[i]))return;
    if(record){void fitCrop(snapshot,current.id,value,false);return;}
    if(drag.current)drag.current.next=value;
    update(current.id,{bounds:value,dirty:true,confirmed:false,needs_review:true},false);
  }
  function pointer(e:PointerEvent<SVGElement>){const m=svg.current?.getScreenCTM();return m?screenToCanvas({x:e.clientX,y:e.clientY},m):null;}
  function startDrag(e:PointerEvent<SVGElement>,corner:boolean){
    if(loading.current||locked||e.button!==0||!current||!snapshot)return;
    const p=pointer(e);if(!p)return;e.preventDefault();svg.current?.focus();svg.current?.setPointerCapture(e.pointerId);
    drag.current={pointer:e.pointerId,...p,bounds:[...current.bounds],next:[...current.bounds],candidate:current.id,corner,before:snapshot};
  }
  function endDrag(){
    const gesture=drag.current;if(!gesture)return;drag.current=null;
    if(gesture.next.every((v,i)=>v===gesture.bounds[i])){setHistory(h=>({...h,present:gesture.before}));return;}
    void fitCrop(gesture.before,gesture.candidate,gesture.next,false);
  }
  function startPreviewPan(e:PointerEvent<HTMLDivElement>){
    if(previewZoom<=1||e.button!==0)return;
    const el=e.currentTarget;
    el.setPointerCapture(e.pointerId);
    panState.current={el,x:e.clientX,y:e.clientY,left:el.scrollLeft,top:el.scrollTop};
  }
  function movePreviewPan(e:PointerEvent<HTMLDivElement>){
    const s=panState.current;if(!s)return;
    s.el.scrollLeft=s.left-(e.clientX-s.x);
    s.el.scrollTop=s.top-(e.clientY-s.y);
  }
  function endPreviewPan(){panState.current=null;}
  async function recognize(){
    if(!selectedPages.length)return;
    if(batchReady){showProcessedPage(selectedPages.includes(options.page)?options.page:selectedPages[0]);setStep(2);return;}
    const changed=selectedPages.filter(number=>!cachedPage(number)?.present&&pageHistories.current.has(JSON.stringify([path,number])));
    if(changed.length&&!await ask(`第 ${changed.join("、")} 页参数已改变，将重新识别；已有校准可撤销恢复。是否继续？`,{title:"更新切字与拟合",kind:"warning"}))return;
    await run("正在批量切字与拟合…",async()=>{
      stopBatch.current=false;
      const state={total:selectedPages.length,done:0,failed:0,current:null as number|null,reused:0};
      const failures:string[]=[],completed=new Map<number,ImportHistory>();
      setProgress({...state});
      for(const number of selectedPages){
        if(stopBatch.current)break;
        const cached=cachedPage(number);
        if(cached?.present){completed.set(number,cached);state.reused++;state.done++;setProgress({...state});continue;}
        state.current=number;setProgress({...state});setSingleProgress({stage:"rasterize",done:0,total:0});
        try{
          const pageSource={path,models,options:{...options,page:number}};
          const token=++progressToken.current;
          const channel=new Channel<{stage:string;done:number;total:number}>(message=>{if(token===progressToken.current)setSingleProgress(message);});
          const next=await invoke<Result>("inkfont_recognize",{path,options:pageSource.options,model_dir:models||null,on_progress:channel});
          const baseline=pageHistories.current.get(JSON.stringify([path,number]));
          const nextHistory=recordImport(baseline||emptyImportHistory(),{source:pageSource,result:next});
          histories.current.set(sourceKey(pageSource),nextHistory);pageHistories.current.set(JSON.stringify([path,number]),nextHistory);
          completed.set(number,nextHistory);setHistory(nextHistory);
        }catch(e){state.failed++;failures.push(`第 ${number} 页：${String(e)}`);}finally{progressToken.current++;}
        state.done++;setProgress({...state});
      }
      state.current=null;setProgress({...state});setSingleProgress(null);
      const displayed=completed.get(options.page)||completed.values().next().value;
      if(displayed?.present){setHistory(displayed);flip(displayed.present.source.options.page);setSelected(displayed.present.result.candidates[0]?.id||"");setEditorRevision(n=>n+1);}
      setStep(1);setPreviewMode("boxes");
      if(failures.length)setError(`部分页面处理失败，已完成结果保留。再次处理只重试未完成页。\n${failures.join("\n")}`);
      else if(stopBatch.current)setError("已停止后续页面，当前页及此前完成结果已保留。可继续处理剩余页面。");
    });
  }
  async function fitCrop(before:Snapshot,id:string,value:Bounds,retry:boolean){
    if(loading.current)return;
    const candidate=before.result.candidates.find(c=>c.id===id);if(!candidate)return;
    const pendingSnapshot:Snapshot={...before,result:{...before.result,candidates:before.result.candidates.map(c=>c.id===id?{...c,bounds:value,dirty:true,confirmed:false,needs_review:true,error:undefined}:c)}};
    const token=++refitToken.current;
    // Crop and its fitted result share one undo entry; a retry replaces that same pending edit.
    setHistory(h=>retry?{...h,present:pendingSnapshot,future:[]}:recordImport({...h,present:before},pendingSnapshot));
    await run("正在自动拟合框内笔迹…",async()=>{
      try{
        const next=await invoke<Partial<Candidate>>("inkfont_refit",{path:before.source.path,options:before.source.options,bounds:value});
        if(token!==refitToken.current)return;
        if(next.error||!next.strokes?.length)throw new Error(next.error||"框内没有可用笔迹，请调整边框后重试。");
        setHistory(h=>h.present!==pendingSnapshot?h:{...h,present:{...pendingSnapshot,result:{...pendingSnapshot.result,candidates:pendingSnapshot.result.candidates.map(c=>c.id===id?{...c,...next,id:c.id,character:c.character,advance_mm:c.advance_mm,bounds:value,error:undefined,dirty:false,confirmed:false,needs_review:true}:c)}}});
        setEditorRevision(n=>n+1);
      }catch(e){
        if(token!==refitToken.current)return;
        setHistory(h=>h.present!==pendingSnapshot?h:{...h,present:{...pendingSnapshot,result:{...pendingSnapshot.result,candidates:pendingSnapshot.result.candidates.map(c=>c.id===id?{...c,error:String(e)}:c)}}});
        throw e;
      }
    });
  }
  async function refit(){if(current&&snapshot)await fitCrop(snapshot,current.id,current.bounds,!!current.dirty);}
  function edited(variant:InkVariant){if(!locked&&current&&!current.dirty)update(current.id,{character:variant.character,advance_mm:variant.advance_mm,canvas:variant.canvas,strokes:variant.strokes,confirmed:false,error:variantError(variant)?current.error:undefined});}
  async function save(){await run("正在追加字形…",async()=>{
    const variants=pending.map(c=>({id:crypto.randomUUID(),character:c.character,width_mm:c.width_mm,height_mm:c.height_mm,advance_mm:c.advance_mm,canvas:inkCanvas(c),strokes:c.strokes}));
    const latest=await invoke<InkPackage>("inkfont_load",{id:pack.id});onSaved(await invoke<InkPackage>("inkfont_save",{package:{...latest,variants:[...latest.variants,...variants]}}));
  });}

  const historyTools=<div className="history-tools" role="group" aria-label="校准历史"><button className="icon-button" title="撤销校准 Ctrl+Z" aria-label="撤销校准" disabled={locked||!history.past.length} onClick={()=>travel()}><Undo2 size={15}/>撤销</button><button className="icon-button" title="重做校准 Ctrl+Shift+Z" aria-label="重做校准" disabled={locked||!history.future.length} onClick={()=>travel(true)}><Redo2 size={15}/>重做</button></div>;
  const zoomControls=<div className="ink-zoom-controls" role="group" aria-label="预览缩放">
    <button className="icon-button" title="缩小" aria-label="缩小预览" disabled={previewZoom<=0.5} onClick={()=>setPreviewZoom(z=>clampZoom(z/1.25))}><Minus size={14}/></button>
    <button className="ink-zoom-value" title="重置为 100%" onClick={()=>setPreviewZoom(1)}>{Math.round(previewZoom*100)}%</button>
    <button className="icon-button" title="放大" aria-label="放大预览" disabled={previewZoom>=4} onClick={()=>setPreviewZoom(z=>clampZoom(z*1.25))}><Plus size={14}/></button>
    <button className="icon-button" title="适配窗口" aria-label="适配预览窗口" onClick={()=>setPreviewZoom(1)}><Maximize2 size={13}/></button>
  </div>;
  const paramField=(field:keyof InkImportOptions,label:string,min:number,max:number,unit="",increment=1)=>(
    <div className="field" key={field}>
      <label>{label}</label>
      <div className="number-input">
        <DraftNumberInput type="number" value={Number(options[field])} min={min} max={max} step={increment} disabled={locked} onChange={e=>setOptions(o=>({...o,[field]:Number(e.target.value)}))}/>
        {unit && <span>{unit}</span>}
      </div>
    </div>
  );
  const previewPage=matches?result:page?.page===options.page?page:null;
  const hasSingleDeterminate=!!(locked&&singleProgress&&progress?.current!==null&&singleProgress.total>0&&singleProgress.stage!=="trace");
  const overallFraction=progress&&progress.total>0
    ? Math.min(1,(progress.done+(locked&&progress.current!==null?singlePageFraction(singleProgress):0))/progress.total)
    : 0;
  const overallPercent=Math.round(overallFraction*100);
  const stepDisabled=(i:number)=>locked||(i===1&&(!path||!selectedPages.length))||(i>=2&&(!matches||!selectedPages.includes(options.page)))||(i===3&&!pending.length);
  const statusNotice:ReactNode=(()=>{
    const errText=error||(step===2?current?.error:"")||"";
    if(errText)return <div role="alert" className="ink-canvas-notice error">{errText}</div>;
    if(busy&&(!progress||step===2))return <div role="status" className="ink-canvas-notice"><span className="ink-notice-dot" aria-hidden="true"/><span>{busy}</span></div>;
    if(step===2&&!locked&&current?.dirty)return <div role="status" className="ink-canvas-notice warn">局部拟合未完成，可重试或调整边框</div>;
    return null;
  })();

  return <div className={`ink-import${step===2?" ink-import-calibrating":""}`} onKeyDownCapture={e=>{
    if((e.ctrlKey||e.metaKey)&&["z","y"].includes(e.key.toLowerCase())&&step>=2){if((e.target as Element).closest("input,textarea,select"))return;e.preventDefault();e.stopPropagation();travel(e.shiftKey||e.key.toLowerCase()==="y");}
  }}>
    <header className="ink-import-header">
      <h2>向「{pack.name}」新增字形</h2>
      <button className="icon-button header-ghost" disabled={locked} onClick={()=>void leave()}><ArrowLeft size={15}/><span>返回字包</span></button>
    </header>

    <nav className="ink-stepper" aria-label="入库步骤">
      {STEPS.map((label,i)=>{
        const isCurrent=step===i,isDone=i<step,disabled=stepDisabled(i);
        return <div className="ink-step-slot" key={label}>
          <button className={`ink-step${isCurrent?" current":""}${isDone?" done":""}`} aria-current={isCurrent?"step":undefined} disabled={disabled} onClick={()=>navigate(i)}>
            <span className="ink-step-index">{isDone?<Check size={12} strokeWidth={2.4}/>:i+1}</span>
            <span className="ink-step-label">{label}</span>
          </button>
          {i<STEPS.length-1&&<StepConnector active={i<step}/>}
        </div>;
      })}
    </nav>

    {step===0&&<div className="ink-step-body">
      <div className="ink-source-pages">
        <aside className="ink-side-panel">
          <div className="ink-side-block">
            <button className="button full action-tile" disabled={locked} onClick={()=>void run("选择文件",async()=>{const p=await open({filters:[{name:"PDF 或图片",extensions:["pdf","png","jpg","jpeg","webp","bmp"]}]});if(typeof p==="string"&&p!==path){setPath(p);setOptions(o=>({...o,page:1}));}})}>
              <FolderOpen size={15}/>
              <span>{path?"重新选择素材":"选择 PDF 或图片素材"}</span>
              <ChevronRight size={14}/>
            </button>
            {path&&<p className="ink-file-path" title={path}>{baseName(path)}</p>}
          </div>

          <div className="ink-side-header">
            <span className="ink-side-title">页面 <small>{selectedPages.length}/{totalPages||0}</small></span>
            <label className={`ink-check-all${!totalPages||locked?" disabled":""}`}>
              <input ref={selectAllRef} type="checkbox" checked={allSelected} disabled={locked||!totalPages} onChange={toggleAllPages}/>
              <span>全选</span>
            </label>
          </div>

          <div className="ink-page-thumbnails">
            {Array.from({length:Math.min(12,Math.max(0,totalPages-thumbStart))},(_,i)=>thumbStart+i+1).map(number=>{
              const isSelected=selectedPages.includes(number),isCurrent=options.page===number;
              return <div key={number} role="button" tabIndex={locked?-1:0} aria-label={`预览第 ${number} 页`} aria-current={isCurrent?"page":undefined} className={`ink-page-card${isCurrent?" active":""}${!isSelected?" unselected":""}`} onClick={()=>{if(!locked)flip(number);}} onKeyDown={e=>{if(!locked&&(e.key==="Enter"||e.key===" ")){e.preventDefault();flip(number);}}}>
                <label className="ink-page-check" onClick={e=>e.stopPropagation()} title={isSelected?"取消勾选此页":"勾选此页参与处理"}>
                  <input type="checkbox" aria-label={`选择第 ${number} 页`} checked={isSelected} disabled={locked} onChange={()=>togglePage(number)}/>
                </label>
                <div className="ink-page-thumb">
                  {thumbs[number]?<img src={thumbs[number]} alt={`第 ${number} 页缩略图`}/>:<span>第 {number} 页</span>}
                </div>
                <span className="ink-page-num">第 {number} 页</span>
              </div>;
            })}
            {!totalPages&&<p className="field-note ink-empty-thumbs">选择素材后显示页面</p>}
          </div>

          {totalPages>12&&<div className="ink-thumb-pager">
            <button className="icon-button header-ghost" disabled={thumbStart===0||locked} onClick={()=>setThumbStart(n=>Math.max(0,n-12))}><ChevronLeft size={14}/>上一组</button>
            <button className="icon-button header-ghost" disabled={thumbStart+12>=totalPages||locked} onClick={()=>setThumbStart(n=>n+12)}>下一组<ChevronRight size={14}/></button>
          </div>}
        </aside>

        <section className="ink-preview-stage">
          <div className="ink-preview-bar">
            <div className="ink-preview-title">
              <strong>整页素材</strong>
              {page&&<span>第 {page.page} / {page.page_count} 页 · {page.width} × {page.height} px</span>}
            </div>
            {zoomControls}
          </div>
          <div ref={previewViewportRef} className={`ink-preview-viewport${previewZoom>1?" zoomable":""}`} onPointerDown={startPreviewPan} onPointerMove={movePreviewPan} onPointerUp={endPreviewPan} onPointerCancel={endPreviewPan}>
            {previewBusy?<p role="status" className="field-note">正在载入页面…</p>
              :page?<div className="ink-preview-frame" style={{width:`${previewZoom*100}%`,height:previewZoom===1?"100%":"auto"}}>
                <img className="ink-source-image" draggable={false} src={page.image_data_url} alt={`素材第 ${page.page} 页整页预览`}/>
              </div>
              :<p className="field-note">选择扫描 PDF 或手写照片后在此预览整页内容。</p>}
          </div>
          {statusNotice}
        </section>
      </div>
      <footer className="ink-stage-footer">
        <div className="ink-page-nav">
          <button className="icon-button" aria-label="上一页" disabled={locked||previewBusy||options.page<=1} onClick={()=>flip(options.page-1)}><ChevronLeft size={15}/></button>
          <DraftNumberInput className="ink-page-input" aria-label="素材页码" type="number" value={options.page} min={1} max={totalPages||1} disabled={locked||!page} onChange={e=>flip(Math.round(Number(e.target.value))||1)}/>
          <span className="ink-page-total">/ {totalPages||"—"} 页</span>
          <button className="icon-button" aria-label="下一页" disabled={locked||previewBusy||!page||options.page>=totalPages} onClick={()=>flip(options.page+1)}><ChevronRight size={15}/></button>
        </div>
        <button className="button primary" disabled={locked||previewBusy||!page||!selectedPages.length} onClick={()=>{if(!selectedPages.includes(options.page))flip(selectedPages[0]);navigate(1);}}>设置切字与拟合<ChevronRight size={15}/></button>
      </footer>
    </div>}

    {step===1&&<div className="ink-step-body">
      <div className="ink-fit-layout">
        <aside className="ink-side-panel">
          <div className="ink-side-scroll">
            <div className="ink-param-section">
              <div className="ink-param-heading">
                <SlidersHorizontal size={15}/>
                <strong>批量转换参数</strong>
                <span>已选 {selectedPages.length} 页</span>
              </div>
              <div className="field-grid">
                {paramField("dpi","分辨率",72,600,"dpi")}
                {paramField("threshold","二值化阈值",1,254)}
              </div>
              {paramField("tolerance_mm","路径展平误差",0.005,1,"mm",0.005)}
              <Toggle label="保守拟合" checked={options.conservative} disabled={locked} onChange={v=>setOptions(o=>({...o,conservative:v}))}/>
            </div>

            <div className="ink-param-section">
              <details className="sub-fold">
                <summary><span>高级参数与本地模型</span><ChevronRight size={13}/></summary>
                <div className="sub-fold-body">
                  <div className="field-grid">
                    {paramField("filter_iterations","预平滑",0,20,"次")}
                    {paramField("error_threshold","曲线误差",0.1,20,"px",0.1)}
                    {paramField("line_threshold","直线误差",0.1,20,"px",0.1)}
                    {paramField("despeckle_level","去斑等级",0,20)}
                  </div>
                  <div className="field">
                    <label>识别模型目录</label>
                    <div className="path-input">
                      <input value={models} placeholder="留空使用默认安装目录" disabled={locked} onChange={e=>setModels(e.target.value)}/>
                      <button className="icon-button" title="选择模型目录" aria-label="选择模型目录" disabled={locked} onClick={()=>void run("选择模型目录",async()=>{const p=await open({directory:true});if(typeof p==="string")setModels(p);})}><FolderOpen size={15}/></button>
                    </div>
                  </div>
                </div>
              </details>

              <details className="sub-fold">
                <summary><span>参考参数对照</span><ChevronRight size={13}/></summary>
                <div className="sub-fold-body">
                  <table className="ink-ref-table">
                    <thead><tr><th>参数</th><th>默认</th><th>保守</th></tr></thead>
                    <tbody>
                      <tr><td>预平滑</td><td>4 次</td><td>0 次</td></tr>
                      <tr><td>曲线误差</td><td>2 px</td><td>0.5 px</td></tr>
                      <tr><td>直线误差</td><td>1 px</td><td>0.5 px</td></tr>
                    </tbody>
                  </table>
                </div>
              </details>
            </div>

            <div className="ink-param-section">
              <div className="field">
                <label>查看预览页</label>
                <select className="text-input" aria-label="预览处理页" value={selectedPages.includes(options.page)?options.page:""} disabled={locked} onChange={e=>{const number=Number(e.target.value);if(cachedPage(number)?.present)showProcessedPage(number);else flip(number);}}>
                  <option value="" disabled>请选择页面</option>
                  {selectedPages.map(number=><option key={number} value={number}>第 {number} 页 · {cachedPage(number)?.present?"已完成":"待处理"}</option>)}
                </select>
              </div>
            </div>
          </div>
        </aside>

        <section className="ink-preview-stage">
          <div className="ink-preview-bar">
            <div className="ink-mode-tabs" role="tablist" aria-label="切字预览模式">
              {([['boxes','切字效果'],['curves','拟合效果'],['overlay','原图与曲线叠加']] as const).map(([mode,label])=>(
                <button key={mode} role="tab" aria-selected={previewMode===mode} className={previewMode===mode?"active":""} onClick={()=>setPreviewMode(mode)}>{label}</button>
              ))}
            </div>
            <div className="ink-preview-actions">
              {matches&&<button className={`icon-button header-ghost${showSlices?" active":""}`} onClick={()=>setShowSlices(s=>!s)}><LayoutGrid size={14}/><span>逐字切片 ({candidates.length})</span></button>}
              {zoomControls}
            </div>
          </div>

          <div ref={previewViewportRef} className={`ink-preview-viewport${previewZoom>1?" zoomable":""}`} onPointerDown={startPreviewPan} onPointerMove={movePreviewPan} onPointerUp={endPreviewPan} onPointerCancel={endPreviewPan}>
            {showSlices&&matches
              ? <div className="ink-fit-glyphs">{candidates.map(c=><button className="button" key={c.id} onClick={()=>{setSelected(c.id);setStep(2);}}><span>{c.character||"?"}</span><div>{c.crop_data_url&&<img src={c.crop_data_url} alt={`${c.character} 原始切片`}/>}<InkGlyphView variant={c}/></div><small>{c.dirty?"局部拟合待重试":c.error?"待修复":"进入校准"}</small></button>)}</div>
              : previewBusy?<p role="status" className="field-note">正在载入页面…</p>
              : previewPage?<div className="ink-preview-frame" style={{width:`${previewZoom*100}%`,height:previewZoom===1?"100%":"auto"}}>
                <svg className="ink-fit-preview" viewBox={`0 0 ${previewPage.width} ${previewPage.height}`} aria-label="切字与拟合预览">
                  {(previewMode!=="curves"||!matches)&&<image href={previewPage.image_data_url} width={previewPage.width} height={previewPage.height} opacity={previewMode==="overlay"&&matches?0.35:1}/>}
                  {matches&&result?.candidates.map(c=>previewMode==="boxes"
                    ? <rect key={c.id} x={c.bounds[0]} y={c.bounds[1]} width={c.bounds[2]} height={c.bounds[3]} fill="transparent" stroke={c.needs_review?"#dc2626":"#2b579a"} strokeWidth="1" vectorEffect="non-scaling-stroke"><title>{c.character}</title></rect>
                    : !c.dirty&&<g key={c.id} transform={glyphPageTransform(c.bounds)}>{c.strokes.map((stroke,i)=><polyline key={i} points={stroke.map(p=>`${p.x},${p.y}`).join(" ")} fill="none" stroke="#2b579a" strokeWidth="1.2" vectorEffect="non-scaling-stroke"/>)}</g>
                  )}
                </svg>
              </div>
              : <p className="field-note">暂无页面预览。</p>}
          </div>
          {statusNotice}
        </section>
      </div>

      <footer className="ink-stage-footer">
        <div className="ink-footer-left">
          <button className="icon-button header-ghost" disabled={locked} onClick={()=>navigate(0)}><ArrowLeft size={14}/>重新选择素材</button>
        </div>
        <div className="ink-footer-right">
          {progress&&<div className="ink-footer-progress" aria-label="切字与拟合进度">
            <div className="ink-progress-meta">
              <span className="ink-progress-main">
                <strong>{progress.done}/{progress.total} 页</strong>
                {locked&&singleProgress&&progress.current!==null
                  ? <span className="ink-progress-stage">· 第 {progress.current} 页 · {STAGE_LABELS[singleProgress.stage]||singleProgress.stage}{hasSingleDeterminate?` ${singleProgress.done}/${singleProgress.total}`:""}</span>
                  : <span className="ink-progress-stage">· 成功 {progress.done-progress.failed} 页{progress.failed>0?` · 失败 ${progress.failed} 页`:""}</span>}
              </span>
              <span className="ink-progress-right">
                {locked&&progress.current!==null&&<span>{elapsed}s</span>}
                <span>{overallPercent}%</span>
              </span>
            </div>
            <div className="ink-track" role="progressbar" aria-label="批量总进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={overallPercent}>
              <div className="ink-track-fill" style={{width:`${overallPercent}%`}}/>
            </div>
          </div>}
          <div className="ink-tools">
            {!locked&&!batchReady&&readyPages.length>0&&<button className="button" onClick={()=>{showProcessedPage(readyPages[0]);setStep(2);}}>先校准已完成页面</button>}
            {locked&&progress?.current!==null
              ? <button className="button danger ink-stop-cta" aria-label="停止后续页面" onClick={()=>{stopBatch.current=true;setBusy("将在当前页完成后停止…");}}><Square size={12} fill="currentColor"/><span>停止</span></button>
              : <button className="button primary" disabled={locked||!selectedPages.length||previewBusy} onClick={()=>void recognize()}>
                  {batchReady?<>进入人工校准<ChevronRight size={15}/></>:readyPages.length>0?`重新切字与拟合（${selectedPages.length} 页）`:`批量切字与拟合（${selectedPages.length} 页）`}
                </button>}
          </div>
        </div>
      </footer>
    </div>}

    {step===2&&result&&<div className="ink-step-body ink-cal-body">
      <div className="ink-calibration-layout">
        <aside className="ink-side-panel ink-cal-sidebar">
          {current&&context?<div className="ink-crop-block">
            <div className="ink-cal-col-head">
              <strong>原稿与切字</strong>
              <span className={`ink-issue-tag ${issueMeta(current).tone}`}>{readyPages.length>1?`P${options.page} · `:""}{issueMeta(current).label}</span>
            </div>
            <div className="ink-crop-preview-wrap">
              <svg className="ink-import-page" ref={svg} viewBox={context.join(" ")} preserveAspectRatio="xMidYMid meet" aria-label="单字附近原稿" tabIndex={0} onPointerMove={e=>{const d=drag.current,p=pointer(e);if(!d||!p||d.pointer!==e.pointerId)return;const dx=p.x-d.x,dy=p.y-d.y;bounds(d.corner?[d.bounds[0],d.bounds[1],d.bounds[2]+dx,d.bounds[3]+dy]:[d.bounds[0]+dx,d.bounds[1]+dy,d.bounds[2],d.bounds[3]],false);}} onPointerUp={endDrag} onPointerCancel={cancelDrag} onLostPointerCapture={()=>{if(drag.current)cancelDrag();}} onKeyDown={e=>{if(e.key==="Escape"&&drag.current){e.preventDefault();cancelDrag();}}}>
                <image href={result.image_data_url} width={result.width} height={result.height} preserveAspectRatio="xMidYMid meet"/>
                <rect x={current.bounds[0]} y={current.bounds[1]} width={current.bounds[2]} height={current.bounds[3]} fill="transparent" stroke="#2b579a" strokeWidth="2" vectorEffect="non-scaling-stroke" onPointerDown={e=>startDrag(e,false)}/>
                <circle cx={current.bounds[0]+current.bounds[2]} cy={current.bounds[1]+current.bounds[3]} r={context[2]/32} fill="#2b579a" aria-label="拖动缩放边框" onPointerDown={e=>startDrag(e,true)}/>
              </svg>
            </div>
            <div className="ink-crop-actions">
              <button className="button" disabled={locked} onClick={()=>void refit()}>{current.dirty?"重试拟合":"重新拟合"}</button>
              <button className="button" disabled={locked} onClick={()=>update(current.id,{excluded:!current.excluded,confirmed:false})}>{current.excluded?"恢复":"排除"}</button>
            </div>
          </div>:<div className="ink-crop-block"><p className="field-note">没有检测到字符。</p></div>}

          <div className="ink-cal-queue-block">
            <div className="ink-cal-col-head">
              <strong>逐字校准</strong>
              <span>{allConfirmedCount}/{allCandidates.length}</span>
            </div>
            <div className="ink-import-queue" role="listbox" aria-label="逐字校准列表">
              {allCandidates.map(({pageNumber,candidate:c})=>{
                const meta=issueMeta(c);
                const isSelected=pageNumber===options.page&&c.id===selected;
                const cls=isSelected?"selected":c.excluded?"excluded":c.confirmed?"confirmed":c.needs_review?"review":"";
                return <button key={`${pageNumber}-${c.id}`} role="option" aria-selected={isSelected} title={`${readyPages.length>1?`第 ${pageNumber} 页 · `:""}${c.character||"?"} · ${meta.label}`} className={`ink-char-tile ${cls}`} disabled={locked} onClick={()=>selectCandidate(pageNumber,c.id)}>{c.character||"?"}</button>;
              })}
            </div>
            <div className="ink-cal-queue-foot">
              <button className="button full" disabled={locked} title="一键确认全部页面中高可信字形" onClick={confirmAllHighConfidence}><CheckCheck size={14}/><span>确认高可信</span></button>
            </div>
          </div>
        </aside>

        <section className="ink-calibration-editor">
          {current?<fieldset disabled={locked||current.dirty} className="ink-editor-fieldset"><InkGlyphEditor key={`${options.page}-${selected}-${editorRevision}`} embedded locked={locked||!!current.dirty} variant={current} packName={pack.name} backgroundUrl={current.crop_data_url} onDraftChange={edited} historyToolbar={null} canvasNotice={statusNotice} onSave={async()=>{}} onExit={()=>{}}/></fieldset>:<>{statusNotice}<p className="field-note" style={{padding:20}}>没有检测到字符。可返回调整参数或更换素材。</p></>}
        </section>
      </div>
      <footer className="ink-stage-footer">
        <div className="ink-footer-left">
          <button className="icon-button header-ghost" disabled={locked} onClick={()=>navigate(1)}><ArrowLeft size={14}/>查看切字与拟合</button>
          {historyTools}
        </div>
        <div className="ink-tools">
          {hasPendingCalibration&&<button className="button primary" disabled={locked||!current||current.dirty||!!current.error||!!variantError(current)} onClick={confirmAndNext}>确认并查看下一个</button>}
          <button className="button primary" disabled={locked||!pending.length} onClick={()=>setConfirmReview(true)}>核对入库 · {pending.length} 个字形</button>
        </div>
      </footer>
      {confirmReview&&<InkConfirm title={`核对并入库 ${pending.length} 个字形？`} confirmText="继续入库" busy={locked} onCancel={()=>setConfirmReview(false)} onConfirm={()=>{setConfirmReview(false);navigate(3);}}>
        <p className="field-note">共包含 {new Set(pending.map(c=>c.character)).size} 个字符{allCandidates.length-allConfirmedCount>0?`；另有 ${allCandidates.length-allConfirmedCount} 个未确认或已排除字形不会入库`:""}。进入下一步后可最终核对并保存到字包。</p>
      </InkConfirm>}
    </div>}

    {step===3&&<div className="ink-step-body ink-confirm-body">
      <section className="ink-confirm-card">
        {statusNotice}
        <h3>追加到「{pack.name}」</h3>
        <p>将保存本次各素材页面共 <strong>{pending.length}</strong> 个已确认字形，包含 <strong>{new Set(pending.map(c=>c.character)).size}</strong> 个字符。</p>
        <div className="ink-confirm-list">
          {includedDrafts.map(d=>{const chosen=d.result.candidates.filter(c=>c.confirmed&&!c.excluded);return chosen.length?<p key={JSON.stringify([d.source.path,d.source.options.page])}><strong>{baseName(d.source.path)} · 第 {d.source.options.page} 页</strong><span>{chosen.length} 个：{chosen.map(c=>c.character).join(" ")}</span></p>:null;})}
        </div>
        <p className="field-note">未勾选页面、未确认或已排除字形不入库；同字的不同写法共同保留。</p>
      </section>
      <footer className="ink-stage-footer">
        <div className="ink-footer-left">
          <button className="icon-button header-ghost" disabled={locked} onClick={()=>navigate(2)}><ArrowLeft size={14}/>返回校准</button>
        </div>
        <button className="button primary" disabled={locked} onClick={()=>void save()}>保存到字包</button>
      </footer>
    </div>}
  </div>;
}

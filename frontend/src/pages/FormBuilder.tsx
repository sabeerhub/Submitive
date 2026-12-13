
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Briefcase, Check, ChevronDown, ClipboardCheck, Copy, GraduationCap, HandCoins, Inbox, MessageSquare, Share2, Ticket, type LucideIcon } from "lucide-react";
import { DashboardLayout } from "../components/DashboardLayout.js";
import { Card } from "../components/ui/Card.js";
import { Skeleton } from "../components/ui/Skeleton.js";
import { ErrorState } from "../components/ui/ErrorState.js";
import { Button } from "../components/ui/Button.js";
import { TextField } from "../components/ui/TextField.js";
import { FieldPalette } from "../components/builder/FieldPalette.js";
import { DraggableFieldList } from "../components/builder/DraggableFieldList.js";
import { FieldSettingsPanel } from "../components/builder/FieldSettingsPanel.js";
import { FIELD_TYPE_META } from "../components/builder/fieldTypes.js";
import { newClientId, type WorkingField } from "../components/builder/types.js";
import { useAuth } from "../contexts/AuthContext.js";
import { api } from "../lib/api.js";
import type { FieldType, FormDetail } from "../types/domain.js";
import { ShareFlyerDialog } from "../components/ShareFlyerDialog.js";
import { CATEGORIES, categoryById, type DuplicatePolicy, type SubmissionCategory } from "../lib/submissionCategories.js";

const CATEGORY_ICONS:Record<SubmissionCategory,LucideIcon>={assignment:GraduationCap,project_review:ClipboardCheck,job:Briefcase,grant:HandCoins,event:Ticket,customer:MessageSquare,general:Inbox};
const FILE_TYPES=["pdf","docx","pptx","zip","jpg","png"] as const;
const STEPS=["Category","Basics","Fields","Rules","Preview"];
const inputClass="w-full rounded-control border border-stone-200 px-3.5 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500";
const labelClass="text-sm font-medium text-ink-900";

interface DraftState{category:SubmissionCategory;title:string;courseCode:string;courseTitle:string;description:string;instructions:string;hasDeadline:boolean;closesAt:string;allowLate:boolean;duplicatePolicy:DuplicatePolicy;identityMode:string;maxUploadSizeMb:number;maxFiles:number;allowedFileTypes:string[];fields:WorkingField[];savedId:string|null}

function presetFields(cat:SubmissionCategory):WorkingField[]{return categoryById(cat).fields.map((f,i)=>({clientId:newClientId(),id:"",position:i,...f}));}
function defaults(cat:SubmissionCategory):DraftState{const p=categoryById(cat);return{category:cat,title:"",courseCode:"",courseTitle:"",description:"",instructions:"",hasDeadline:p.deadlineDefault,closesAt:"",allowLate:p.allowLate,duplicatePolicy:p.duplicatePolicy,identityMode:p.identityMode,maxUploadSizeMb:p.maxUploadSizeMb,maxFiles:5,allowedFileTypes:[...p.allowedFileTypes],fields:presetFields(cat),savedId:null};}

export default function FormBuilder(){
 const{id}=useParams();const[searchParams]=useSearchParams();const templateId=searchParams.get("template");
 const isEditing=!!id;const{activeWorkspace:workspace}=useAuth();const navigate=useNavigate();
 const[step,setStep]=useState(1);const[d,setD]=useState<DraftState>(()=>defaults("assignment"));
 const[selectedId,setSelectedId]=useState<string|null>(null);const[error,setError]=useState<string|null>(null);
 const[busy,setBusy]=useState(false);const[loaded,setLoaded]=useState(!isEditing&&!templateId);const[loadError,setLoadError]=useState(false);
 const[reloadKey,setReloadKey]=useState(0);const[autosaved,setAutosaved]=useState(false);
 const[submissionUrl,setSubmissionUrl]=useState<string|null>(null);const[createdForm,setCreatedForm]=useState<any>(null);
 const[shareOpen,setShareOpen]=useState(false);const[copied,setCopied]=useState(false);const restored=useRef(false);
 const[categoryOpen,setCategoryOpen]=useState(false);const categoryRef=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(!categoryOpen)return;const close=(e:MouseEvent)=>{if(categoryRef.current&&!categoryRef.current.contains(e.target as Node))setCategoryOpen(false);};
  const esc=(e:KeyboardEvent)=>{if(e.key==="Escape")setCategoryOpen(false);};
  document.addEventListener("mousedown",close);document.addEventListener("keydown",esc);
  return()=>{document.removeEventListener("mousedown",close);document.removeEventListener("keydown",esc);};},[categoryOpen]);
 const set=(patch:Partial<DraftState>)=>setD(prev=>({...prev,...patch}));
 const preset=categoryById(d.category);

 // Autosave draft on this device while creating (no work lost).
 useEffect(()=>{if(isEditing||templateId||!workspace)return;const key=`submitiv-draft-${workspace.id}`;
   if(!restored.current){restored.current=true;try{const raw=localStorage.getItem(key);if(raw){const saved=JSON.parse(raw);if(saved?.title!==undefined){setD(saved);setAutosaved(true);return;}}}catch{}}
   const t=setTimeout(()=>{try{localStorage.setItem(key,JSON.stringify(d));setAutosaved(true);}catch{}},600);return()=>clearTimeout(t);
 },[d,workspace,isEditing,templateId]);

 useEffect(()=>{const src=isEditing?id:templateId;if(!src)return;setLoadError(false);
  api.get<{form:FormDetail}>(`/forms/manage/${src}`).then(({form})=>{
   const cat=(form.category??"general") as SubmissionCategory;
   setD({category:cat,title:isEditing?form.title:`${form.title} (Copy)`,courseCode:form.course_code??"",courseTitle:form.course_title??"",description:form.description??"",instructions:form.instructions??"",hasDeadline:!!form.closes_at,closesAt:isEditing&&form.closes_at?form.closes_at.slice(0,16):"",allowLate:!!form.allow_late,duplicatePolicy:form.duplicate_policy,identityMode:form.identity_mode??"email_or_registration",maxUploadSizeMb:form.max_upload_size_mb,maxFiles:form.max_files,allowedFileTypes:form.allowed_file_types,fields:form.form_fields.map(f=>({...f,clientId:newClientId()})).sort((a,b)=>a.position-b.position),savedId:isEditing?form.id:null});
   setStep(isEditing?2:1);setLoaded(true);
  }).catch(()=>setLoadError(true));
 },[id,templateId,isEditing,reloadKey]);

 const chooseCategory=(cat:SubmissionCategory)=>{const next=defaults(cat);setD(prev=>({...next,title:prev.title,description:prev.description,instructions:prev.instructions,courseCode:prev.courseCode,courseTitle:prev.courseTitle,savedId:prev.savedId}));setSelectedId(null);};
 const selectedField=d.fields.find(f=>f.clientId===selectedId)??null;
 const addField=(type:FieldType)=>{const meta=FIELD_TYPE_META[type];const field:WorkingField={clientId:newClientId(),id:"",field_type:type,label:meta.defaultLabel,is_required:false,position:d.fields.length,options:meta.hasOptions?["Option 1","Option 2"]:undefined};set({fields:[...d.fields,field]});setSelectedId(field.clientId);};
 const checklist=useMemo(()=>[
   {label:"Category chosen",ok:true},
   {label:"Title added",ok:d.title.trim().length>=2},
   {label:"At least one field",ok:d.fields.length>0},
   {label:preset.deadlineRequired?"Deadline set (required for assignment)":"Deadline set or no deadline",ok:!preset.deadlineRequired||(d.hasDeadline&&!!d.closesAt)},
   {label:"File types allowed",ok:d.allowedFileTypes.length>0},
 ],[d,preset]);
 const canPublish=checklist.every(c=>c.ok);

 const validateStep=():boolean=>{setError(null);
   if(step===2&&d.title.trim().length<2){setError("Give your submission a title.");return false;}
   if(step===3&&d.fields.length===0){setError("Add at least one field.");return false;}
   if(step===4){if(preset.deadlineRequired&&(!d.hasDeadline||!d.closesAt)){setError("Assignment needs a deadline.");return false;}
     if(d.hasDeadline&&!d.closesAt){setError("Pick deadline date and time, or turn deadline off.");return false;}
     if(d.allowedFileTypes.length===0){setError("Allow at least one file type.");return false;}}
   return true;};

 const payload=(status:"draft"|"live")=>({
   workspace_id:workspace!.id,category:d.category,title:d.title.trim(),
   course_code:d.courseCode.trim()||undefined,course_title:d.courseTitle.trim()||undefined,
   description:d.description||undefined,instructions:d.instructions||undefined,
   closes_at:d.hasDeadline&&d.closesAt?new Date(d.closesAt).toISOString():null,
   allow_late:d.category==="assignment"?false:d.allowLate,status,
   timezone:Intl.DateTimeFormat().resolvedOptions().timeZone||"UTC",
   max_upload_size_mb:d.maxUploadSizeMb,max_files:d.maxFiles,allowed_file_types:d.allowedFileTypes,
   duplicate_policy:d.category==="assignment"?"one_per_matric":d.duplicatePolicy,identity_mode:d.identityMode,
   fields:d.fields.map((f,i)=>({field_type:f.field_type,label:f.label,placeholder:f.placeholder||undefined,help_text:f.help_text||undefined,description:f.description||undefined,is_required:f.is_required,options:f.options,position:i})),
 });

 const save=async(status:"draft"|"live")=>{
   if(!workspace)return;if(status==="live"&&!canPublish){setError("Finish the publish checklist first.");return;}
   setBusy(true);setError(null);
   try{
     if(d.savedId){await api.patch(`/forms/manage/${d.savedId}`,payload(status));
       if(status==="draft"){setError(null);alert("Draft saved.");}
       else{const{form}=await api.get<{form:FormDetail}>(`/forms/manage/${d.savedId}`);finish(form);}
     }else{const res=await api.post<{submission_url:string;form:any}>("/forms/manage",payload(status));
       set({savedId:res.form.id});
       if(status==="draft")alert("Draft saved. You can continue editing.");
       else finish(res.form,res.submission_url);
     }
     if(status==="live"&&workspace)localStorage.removeItem(`submitiv-draft-${workspace.id}`);
   }catch(err){setError(err instanceof Error?err.message:"Could not save. Try again.");}
   finally{setBusy(false);}
 };
 const finish=(form:any,url?:string)=>{setSubmissionUrl(url??`${window.location.origin}/s/${form.slug}`);
   setCreatedForm({title:d.title,course_code:d.courseCode||null,course_title:d.courseTitle||null,description:d.description||null,instructions:d.instructions||null,closes_at:d.hasDeadline&&d.closesAt?new Date(d.closesAt).toISOString():null,timezone:form.timezone,slug:form.slug});};

 if(loadError)return(<DashboardLayout title="Submission not found" action={<span/>}><ErrorState title="This submission form could not load" description="Try again first. Nothing saved is changed." action={<div className="flex gap-3 justify-center"><Button onClick={()=>setReloadKey(k=>k+1)}>Try again</Button><Button variant="outline" onClick={()=>navigate("/dashboard/forms")}>Back</Button></div>}/></DashboardLayout>);
 if(!loaded)return(<DashboardLayout title="Loading…" action={<span/>}><div className="max-w-2xl mx-auto"><Skeleton className="h-40"/></div></DashboardLayout>);
 if(submissionUrl)return(<DashboardLayout title="Submission created" action={<span/>}><Card elevation="md" className="max-w-lg mx-auto text-center py-12">
   <div className="mx-auto h-12 w-12 rounded-full bg-primary-50 flex items-center justify-center mb-4"><Check className="text-primary-600" size={22}/></div>
   <h2 className="font-display text-lg text-ink-900">Your submission is live</h2>
   <p className="text-sm text-ink-600 mt-1.5">Share this link. No account needed to submit.</p>
   <div className="flex items-center justify-between bg-stone-50 rounded-control px-4 py-3 mt-6 text-sm border border-stone-100"><span className="font-mono text-primary-700 truncate">{submissionUrl}</span>
   <button aria-label="Copy link" onClick={async()=>{await navigator.clipboard.writeText(submissionUrl);setCopied(true);}} className="ml-3 shrink-0 min-h-[44px]">{copied?<Check size={16}/>:<Copy size={16}/>}</button></div>
   <div className="flex flex-col sm:flex-row gap-2.5 justify-center mt-8"><Button onClick={()=>setShareOpen(true)}><Share2 size={16}/> Share flyer + link</Button>
   <Button variant="outline" onClick={()=>navigate("/dashboard")}>Back to dashboard</Button></div>
   <ShareFlyerDialog form={createdForm} open={shareOpen} onClose={()=>setShareOpen(false)}/></Card></DashboardLayout>);

 return(<DashboardLayout title={isEditing?"Edit Submission":"New Submission"} action={<span/>}>
  <div className="max-w-4xl mx-auto flex flex-col gap-6">
   <ol className="flex items-center gap-2 sm:gap-3" aria-label="Submission creation steps">
    {STEPS.map((label,i)=>{const n=i+1;const done=n<step;const current=n===step;return(
     <li key={label} className="flex items-center gap-2 sm:gap-3" aria-current={current?"step":undefined}>
      <span className={`h-8 w-8 shrink-0 rounded-full flex items-center justify-center text-sm font-medium ${current||done?"bg-primary-600 text-white":"bg-stone-100 text-ink-400"}`}>{done?<Check size={16}/>:n}</span>
      <span className={`text-sm ${current?"font-medium text-ink-900":"text-ink-400"} ${current?"":"hidden sm:inline"}`}>{label}</span>
      {n<5&&<span className="h-px w-3 sm:w-6 bg-stone-200" aria-hidden="true"/>}</li>);})}
   </ol>
   {autosaved&&!isEditing&&<p className="text-xs text-ink-400 -mt-3">Draft autosaved on this device.</p>}

   {step===1&&<Card className="max-w-xl mx-auto w-full p-5 sm:p-6">
     <h2 className="text-xl leading-7 font-medium text-ink-900">What are you collecting?</h2>
     <p className="text-sm leading-5 text-ink-600 mt-1.5">Choose one. Ready fields will fill, you can edit the details after.</p>
     <div className="relative mt-5" ref={categoryRef}>
      <span className={labelClass} id="category-label">Category</span>
      {(()=>{const Icon=CATEGORY_ICONS[d.category];return(
      <button type="button" aria-labelledby="category-label" aria-haspopup="listbox" aria-expanded={categoryOpen}
       onClick={()=>setCategoryOpen(o=>!o)}
       className={`mt-2 w-full flex items-center gap-3 px-4 min-h-[56px] py-2 text-left bg-white border rounded-control transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/30 ${categoryOpen?"border-primary-600":"border-stone-200 hover:border-stone-300"}`}>
       <span className="h-8 w-8 shrink-0 rounded-control bg-primary-600 text-white flex items-center justify-center"><Icon size={16}/></span>
       <span className="flex-1 min-w-0">
        <span className="block text-[15px] leading-5 font-medium text-ink-900">{preset.name}</span>
        <span className="block text-[13px] leading-4 text-ink-400 truncate">{preset.help}</span>
       </span>
       <ChevronDown size={16} className={`shrink-0 text-ink-400 transition-transform ${categoryOpen?"rotate-180":""}`}/>
      </button>);})()}
      {categoryOpen&&<div role="listbox" aria-label="Category" className="absolute z-20 left-0 right-0 w-full mt-2 p-1.5 bg-white border border-stone-200 rounded-card shadow-md">
       <div className="flex flex-col gap-0.5 max-h-[420px] overflow-y-auto">
       {CATEGORIES.map(c=>{const Icon=CATEGORY_ICONS[c.id];const selected=d.category===c.id;return(
        <button key={c.id} type="button" role="option" aria-selected={selected}
         onClick={()=>{chooseCategory(c.id);setCategoryOpen(false);}}
         className={`w-full flex items-center gap-3 px-3 py-2 min-h-[52px] rounded-control text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500 ${selected?"bg-primary-50":"bg-white hover:bg-stone-50 active:bg-stone-100"}`}>
         <span className={`h-8 w-8 shrink-0 rounded-control flex items-center justify-center ${selected?"bg-primary-600 text-white":"bg-stone-100 text-ink-600"}`}><Icon size={16}/></span>
         <span className="flex-1 min-w-0">
          <span className="block text-[15px] leading-5 font-medium text-ink-900">{c.name}</span>
          <span className="block text-[13px] leading-4 text-ink-400 truncate">{c.help}</span>
         </span>
         {selected&&<span className="h-5 w-5 shrink-0 rounded-full bg-primary-600 text-white flex items-center justify-center"><Check size={12} strokeWidth={3}/></span>}
        </button>);})}
       </div>
      </div>}
     </div>
     <p className="mt-4 text-xs leading-5 text-ink-400">
      {preset.name} fills: {preset.fields.map(f=>f.label).join(" · ")}. Edit anything in the next steps.
     </p>
    </Card>}

   {step===2&&<Card><h2 className="font-medium text-ink-900 mb-4">Basics</h2>
     <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      <div className="col-span-2"><TextField label="Title" placeholder={d.category==="assignment"?"CSC 308 Assignment 1":"Title"} value={d.title} onChange={e=>set({title:e.target.value})}/></div>
      {d.category==="assignment"&&<><TextField label="Course code" placeholder="CSC 308" value={d.courseCode} onChange={e=>set({courseCode:e.target.value})}/>
      <TextField label="Course title" placeholder="Operating Systems" value={d.courseTitle} onChange={e=>set({courseTitle:e.target.value})}/></>}
      <div className="col-span-2 flex flex-col gap-1.5"><label className={labelClass}>Instructions / question</label>
       <textarea rows={3} className={inputClass} value={d.instructions} onChange={e=>set({instructions:e.target.value})} placeholder="Tell people exactly what to submit."/></div>
      <div className="col-span-2 flex flex-col gap-1.5"><label className={labelClass}>Description (optional)</label>
       <textarea rows={2} className={inputClass} value={d.description} onChange={e=>set({description:e.target.value})}/></div>
     </div></Card>}

   {step===3&&<Card className="p-0 overflow-hidden"><div className="p-5 pb-0"><h2 className="font-medium text-ink-900">Fields</h2>
     <p className="text-sm text-ink-600 mt-1">Ready fields from {preset.name}. Add, remove, reorder, or change required.</p></div>
     <div className="grid grid-cols-1 lg:grid-cols-[200px_1fr_300px] min-h-[400px] mt-4">
      <div className="border-b lg:border-b-0 lg:border-r border-stone-100 p-4"><p className="text-2xs font-medium text-ink-400 uppercase tracking-wider mb-2">Add fields</p><FieldPalette onAdd={addField}/></div>
      <div className="p-5 bg-stone-50/50"><DraggableFieldList fields={d.fields} selectedId={selectedId} onSelect={setSelectedId}
        onReorder={(from,to)=>{const next=[...d.fields];const[m]=next.splice(from,1);next.splice(to,0,m);set({fields:next.map((f,i)=>({...f,position:i}))});}}
        onRemove={cid=>set({fields:d.fields.filter(f=>f.clientId!==cid)})}/></div>
      <div className="border-t lg:border-t-0 lg:border-l border-stone-100 p-5"><p className="text-2xs font-medium text-ink-400 uppercase tracking-wider mb-3">Field settings</p>
       <FieldSettingsPanel field={selectedField} onChange={patch=>{if(selectedId)set({fields:d.fields.map(f=>f.clientId===selectedId?{...f,...patch}:f)});}}/></div>
     </div></Card>}

   {step===4&&<Card><h2 className="font-medium text-ink-900">Rules</h2>
     <p className="text-sm text-ink-600 mt-1">Starting rules for {preset.name}. You can change them{d.category==="assignment"?" except assignment deadline and one per reg number":""}.</p>
     <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-5">
      <div className="flex flex-col gap-1.5"><label className={labelClass}>Deadline</label>
       <select className={inputClass} value={d.hasDeadline?"on":"off"} disabled={preset.deadlineRequired} onChange={e=>set({hasDeadline:e.target.value==="on"})}>
        <option value="on">Has deadline</option><option value="off">No deadline</option></select>
       {preset.deadlineRequired&&<p className="text-xs text-ink-400">Required for assignment. After deadline, link is unavailable. Timeout.</p>}</div>
      {d.hasDeadline&&<TextField label="Deadline date and time" type="datetime-local" value={d.closesAt} onChange={e=>set({closesAt:e.target.value})}/>}
      <div className="flex flex-col gap-1.5"><label className={labelClass}>Late submission</label>
       <select className={inputClass} value={d.allowLate?"allow":"block"} disabled={d.category==="assignment"} onChange={e=>set({allowLate:e.target.value==="allow"})}>
        <option value="block">Block after deadline</option><option value="allow">Allow late</option></select>
       {d.category==="assignment"&&<p className="text-xs text-ink-400">Assignment: no late mark. Link not available after timeout.</p>}</div>
      <div className="flex flex-col gap-1.5"><label className={labelClass}>One submission per person</label>
       <select className={inputClass} value={d.duplicatePolicy} disabled={d.category==="assignment"} onChange={e=>set({duplicatePolicy:e.target.value as DuplicatePolicy})}>
        <option value="unlimited">Many allowed</option><option value="one_per_email">One per email</option>
        <option value="one_per_matric">One per registration number</option><option value="one_per_phone">One per phone</option>
        <option value="one_per_employee_id">One per employee ID</option><option value="one_per_organization">One per organisation</option></select></div>
      <div className="flex flex-col gap-1.5"><label className={labelClass}>Identity for tracking</label>
       <select className={inputClass} value={d.identityMode} onChange={e=>set({identityMode:e.target.value})}>
        <option value="email_or_registration">Email or registration number</option><option value="registration">Registration number only</option><option value="email">Email only</option></select></div>
      <TextField label="Max upload size (MB)" type="number" value={d.maxUploadSizeMb} onChange={e=>set({maxUploadSizeMb:Number(e.target.value)})}/>
      <TextField label="Max files" type="number" value={d.maxFiles} onChange={e=>set({maxFiles:Number(e.target.value)})}/>
     </div>
     <p className={`${labelClass} mt-5 mb-2`}>Allowed file types</p>
     <div className="flex flex-wrap gap-2">{FILE_TYPES.map(t=>(<button key={t} type="button" onClick={()=>set({allowedFileTypes:d.allowedFileTypes.includes(t)?d.allowedFileTypes.filter(x=>x!==t):[...d.allowedFileTypes,t]})}
       className={`px-3.5 min-h-[44px] rounded-control text-sm font-medium border ${d.allowedFileTypes.includes(t)?"bg-primary-600 border-primary-600 text-white":"border-stone-200 text-ink-600"}`}>.{t}</button>))}</div>
    </Card>}

   {step===5&&<div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
     <Card><h2 className="font-medium text-ink-900">Preview</h2><p className="text-xs text-ink-400 mt-1">What submitter sees.</p>
      <div className="mt-5 border border-stone-100 rounded-card p-5">
       <p className="text-xs text-primary-700 font-medium">{preset.name}</p>
       <h3 className="font-display text-xl text-ink-900 mt-1">{d.title||"Your title"}</h3>
       {d.instructions&&<p className="text-sm text-ink-600 mt-2 whitespace-pre-wrap">{d.instructions}</p>}
       <p className="text-xs text-ink-400 mt-3">{d.hasDeadline&&d.closesAt?`Deadline: ${new Date(d.closesAt).toLocaleString()}`:"No deadline"}</p>
       <div className="flex flex-col gap-3 mt-5">{d.fields.map(f=>(<div key={f.clientId}><label className={labelClass}>{f.label}{f.is_required?" *":""}</label>
         <div className="mt-1 rounded-control border border-stone-200 px-3.5 py-2.5 text-sm text-ink-400">{f.field_type==="file_upload"?"Choose file":f.options?f.options.join(" / "):"Answer"}</div></div>))}</div>
      </div></Card>
     <Card><h2 className="font-medium text-ink-900">Publish checklist</h2>
      <ul className="mt-4 flex flex-col gap-3">{checklist.map(c=>(<li key={c.label} className="flex items-center gap-3 text-sm">
        <span className={`h-6 w-6 rounded-full flex items-center justify-center ${c.ok?"bg-primary-600 text-white":"bg-stone-100 text-ink-400"}`}>{c.ok?<Check size={14}/>:"!"}</span>
        <span className={c.ok?"text-ink-900":"text-ink-600"}>{c.label}</span></li>))}</ul>
      <p className="text-sm text-ink-600 mt-5">After publish: share link, QR flyer, receipt with reference, tracking for submitter.</p>
      <div className="flex flex-col gap-2.5 mt-6">
       <Button disabled={busy||!canPublish} onClick={()=>save("live")}>{busy?"Publishing…":"Publish submission"}</Button>
       <Button variant="outline" disabled={busy} onClick={()=>save("draft")}>Save draft</Button>
      </div></Card>
    </div>}

   {error&&<p role="alert" className="text-sm font-medium text-ink-900">{error}</p>}
   <div className="flex justify-between gap-3 pb-8">
    <Button variant="outline" disabled={step===1} onClick={()=>setStep(step-1)}>Back</Button>
    <div className="flex gap-3">
     {step<5&&<Button variant="outline" disabled={busy} onClick={()=>save("draft")}>Save draft</Button>}
     {step<5&&<Button onClick={()=>{if(validateStep())setStep(step+1);}}>Next</Button>}
    </div>
   </div>
  </div></DashboardLayout>);
}

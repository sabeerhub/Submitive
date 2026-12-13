import type { FieldType } from "../types/domain.js";

export type SubmissionCategory = "assignment"|"project_review"|"job"|"grant"|"event"|"customer"|"general";
export type DuplicatePolicy = "unlimited"|"one_per_email"|"one_per_matric"|"one_per_employee_id"|"one_per_phone"|"one_per_organization";

export interface PresetField { field_type: FieldType; label: string; is_required: boolean; options?: string[] }
export interface CategoryPreset {
  id: SubmissionCategory; name: string; help: string;
  fields: PresetField[];
  deadlineRequired: boolean; deadlineDefault: boolean; allowLate: boolean;
  duplicatePolicy: DuplicatePolicy; identityMode: "email"|"registration"|"email_or_registration";
  maxUploadSizeMb: number; allowedFileTypes: string[];
}
const f=(field_type:FieldType,label:string,is_required=true,options?:string[]):PresetField=>({field_type,label,is_required,options});

export const CATEGORIES: CategoryPreset[] = [
 {id:"assignment",name:"Assignment",help:"Lecturer collects student work before a deadline.",deadlineRequired:true,deadlineDefault:true,allowLate:false,duplicatePolicy:"one_per_matric",identityMode:"email_or_registration",maxUploadSizeMb:20,allowedFileTypes:["pdf","docx","jpg","png"],
  fields:[f("full_name","Full Name"),f("matric_number","Registration Number"),f("email","Email Address"),f("file_upload","Assignment File")]},
 {id:"project_review",name:"Project review",help:"Reviewer approves, rejects, or asks correction.",deadlineRequired:false,deadlineDefault:false,allowLate:true,duplicatePolicy:"unlimited",identityMode:"email",maxUploadSizeMb:50,allowedFileTypes:["pdf","docx","pptx","zip","jpg","png"],
  fields:[f("full_name","Full Name"),f("email","Email Address"),f("short_text","Project Title"),f("url","Project Link",false),f("file_upload","Project File",false),f("long_text","Description")]},
 {id:"job",name:"Job application",help:"Collect applications and CVs.",deadlineRequired:false,deadlineDefault:true,allowLate:false,duplicatePolicy:"one_per_email",identityMode:"email",maxUploadSizeMb:10,allowedFileTypes:["pdf"],
  fields:[f("full_name","Full Name"),f("email","Email Address"),f("phone","Phone Number"),f("short_text","Position"),f("file_upload","CV File"),f("long_text","Cover Letter",false)]},
 {id:"grant",name:"Grant or funding",help:"Organisations apply with a proposal.",deadlineRequired:false,deadlineDefault:true,allowLate:false,duplicatePolicy:"one_per_organization",identityMode:"email",maxUploadSizeMb:20,allowedFileTypes:["pdf"],
  fields:[f("organization","Organisation Name"),f("full_name","Contact Name"),f("email","Email Address"),f("phone","Phone Number"),f("file_upload","Proposal File"),f("number","Amount Requested")]},
 {id:"event",name:"Event registration",help:"People register for an event.",deadlineRequired:false,deadlineDefault:true,allowLate:false,duplicatePolicy:"one_per_email",identityMode:"email",maxUploadSizeMb:10,allowedFileTypes:["pdf","jpg","png"],
  fields:[f("full_name","Full Name"),f("email","Email Address"),f("phone","Phone Number"),f("dropdown","Ticket Type",true,["Regular","VIP"]),f("file_upload","Payment Proof",false)]},
 {id:"customer",name:"Customer request",help:"Customers send requests anytime.",deadlineRequired:false,deadlineDefault:false,allowLate:true,duplicatePolicy:"unlimited",identityMode:"email",maxUploadSizeMb:20,allowedFileTypes:["pdf","docx","jpg","png"],
  fields:[f("full_name","Full Name"),f("email","Email Address"),f("phone","Phone Number",false),f("short_text","Request Type"),f("long_text","Message"),f("file_upload","Attachment",false)]},
 {id:"general",name:"General submission",help:"Anything else you need collect.",deadlineRequired:false,deadlineDefault:false,allowLate:true,duplicatePolicy:"unlimited",identityMode:"email",maxUploadSizeMb:20,allowedFileTypes:["pdf","docx","pptx","zip","jpg","png"],
  fields:[f("full_name","Full Name"),f("email","Email Address"),f("short_text","Title"),f("long_text","Message",false),f("file_upload","File",false)]},
];
export const categoryById=(id?:string|null)=>CATEGORIES.find(c=>c.id===id)??CATEGORIES[6];

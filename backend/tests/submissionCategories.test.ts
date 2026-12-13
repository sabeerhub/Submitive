import { describe, expect, it } from "vitest";
import { getDeadlineState, assertFormIsOpen } from "../src/services/deadlineEngine.js";
import { validateCategoryRules } from "../src/services/categoryRules.js";
const past="2020-01-01T00:00:00.000Z";
describe("category rules",()=>{
 it("assignment after deadline timeout, even if allow_late true in data",()=>{
   expect(getDeadlineState({status:"live",opens_at:null,closes_at:past,category:"assignment",allow_late:true}).isOpen).toBe(false);
   expect(()=>assertFormIsOpen({status:"live",opens_at:null,closes_at:past,category:"assignment"})).toThrow(/Timeout/);
 });
 it("no deadline stays open; allow_late other category stays open",()=>{
   expect(getDeadlineState({status:"live",opens_at:null,closes_at:null,category:"customer"}).isOpen).toBe(true);
   expect(getDeadlineState({status:"live",opens_at:null,closes_at:past,category:"project_review",allow_late:true}).isOpen).toBe(true);
 });
 it("assignment validation",()=>{
   expect(()=>validateCategoryRules({category:"assignment",closes_at:null})).toThrow(/deadline/);
   expect(()=>validateCategoryRules({category:"assignment",closes_at:past,allow_late:true,duplicate_policy:"one_per_matric"})).toThrow(/late/);
   expect(()=>validateCategoryRules({category:"assignment",closes_at:past,duplicate_policy:"unlimited"})).toThrow(/one submission/);
   expect(()=>validateCategoryRules({category:"general",closes_at:null,allow_late:true})).not.toThrow();
 });
});

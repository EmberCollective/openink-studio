import test from "node:test";
import assert from "node:assert/strict";
import {writableArea} from "./writableArea.ts";
test("fit uses the full chosen page without A4 clipping",()=>{
  assert.deepEqual(writableArea(420,600,10),{x:10,y:10,width:400,height:580});
});
test("invalid page geometry cannot produce a fit",()=>{
  for(const args of [[210,NaN,0],[210,297,NaN],[NaN,297,0],[210,297,-1],[20,20,10]])assert.equal(writableArea(...args),null);
});

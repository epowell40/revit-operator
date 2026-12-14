import {test} from "node:test";
import assert from "node:assert/strict";
import { fitSupportedSpan } from "../src/equipment/supported_span.js";

test("A rigid shift must fit every support and preserve length",()=>{
  const brief={lengthIn:54,maxShiftIn:9};
  assert.deepEqual(fitSupportedSpan({...brief,rows:[[[4,64]],[[27,65],[5,27]],[[0,59]]]}),
    {status:"supported",shiftIn:5,endIn:59});
  assert.deepEqual(fitSupportedSpan({...brief,rows:[[[-8,52]],[[0,51],[-6,8]]]}),
    {status:"supported",shiftIn:-3,endIn:51});
  assert.deepEqual(fitSupportedSpan({...brief,rows:[[[-7,55]],[[0,54]]]}),
    {status:"supported",shiftIn:0,endIn:54});
});

test("A short face, narrow gap, unsupported channel or excessive slide holds the run",()=>{
  const fit=(rows:[number,number][][])=>fitSupportedSpan({lengthIn:60,maxShiftIn:11,rows});
  assert.equal(fit([[[0,60]],[[1,58]]]).status,"held");
  assert.equal(fit([[[0,22],[22.03,70]]]).status,"held");
  assert.equal(fit([[[-5,65]],[]]).status,"held");
  assert.equal(fit([[[12,77]]]).status,"held");
  assert.equal(fit([[[3,65]],[[-2,61]]]).status,"held");
  assert.equal(fit([[[-1,60]],[[0,60]]]).status,"supported");
  assert.throws(()=>fit([]));
  assert.throws(()=>fit([[[0,NaN]]]));
  assert.throws(()=>fit([[[17,16]]]));
  assert.throws(()=>fitSupportedSpan({lengthIn:30,maxShiftIn:8,rows:[[[5,38]]]}));
});

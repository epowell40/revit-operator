import { createHash } from 'node:crypto';

/** Pure dry planning. No file, model, account or tool operations. The caller
 * provides normalized observations from a single identified target revision. */
export interface DocumentSnapshot { documentKey: string; revision: string }
export interface RectIn { left: number; bottom: number; right: number; top: number }
export interface PointIn { x: number; y: number }
export interface TitleBlockSpec {
  typeId: number;
  widthIn: number;
  heightIn: number;
  orientation: 'portrait' | 'landscape' | null;
  /** Confirmed single usable rectangle excluding frame, title and reserved areas. */
  usableIn: RectIn;
}
export type ViewFootprint =
  | { paperWidthIn: number; paperHeightIn: number }
  | { modelWidthFt: number; modelHeightFt: number; scale: number;
      /** Explicit total paper allowance for annotation and crop overhang. */
      extraWidthIn: number; extraHeightIn: number };
export interface SheetRow { number: string; name: string }
/** Both inputs share the actual crop axes and model-foot datum. Include required
 * clearances in requiredFt. No rotation, positioning or crop changes are inferred. */
export interface PlanCropCheck {
  requiredFt: { left: number; bottom: number; right: number; top: number };
  originFt: { x: number; y: number } | null;
}
export interface PlanCropReview {
  viewId: number;
  status: 'span-too-small' | 'origin-unresolved' | 'offset-clipped' | 'contains-required';
  spanSlackFt: [number, number];
  /** Left, bottom, right, top. Negative is outside. Null means no observed origin. */
  edgeSlackFt: [number, number, number, number] | null;
}
export interface ViewRecord {
  id: number;
  kind: 'plan' | 'drafting' | 'legend' | 'schedule' | 'sheet-list' | '3d';
  footprint: ViewFootprint | null;
  cropCheck?: PlanCropCheck;
  isTemplate?: boolean;
  /** Optional native listing rows for later comparison, never inferred from names. */
  indexRows?: readonly SheetRow[];
}
export interface SheetRequest extends SheetRow {
  key: string;
  purpose: 'cover' | 'index' | 'plan';
  viewIds: readonly number[];
}
export interface PriorCreation {
  documentKey: string;
  sheetId: number;
  key?: string;
  intentHash: string;
  /** A trusted adapter must independently verify the retained creation receipt. */
  confirmed: true;
}
export interface SheetRecord extends SheetRow {
  id: number;
  titleBlockTypeId: number;
  placeholder?: boolean;
  appearsInSheetList?: boolean;
  placements: readonly { viewId: number; centerIn: PointIn; elementId?: number }[];
  priorCreation?: PriorCreation;
}
export interface StarterSheetSetInput {
  source: DocumentSnapshot;
  target: DocumentSnapshot & { templateRef: string | null };
  standards: { templateRef: string | null; titleBlock: TitleBlockSpec | null; gapIn: number };
  sheets: readonly SheetRequest[];
  inventory: DocumentSnapshot & {
    complete: boolean;
    /** A normalizer must never declare an unresolved write complete. */
    unresolvedOperations?: number;
    titleBlockTypeIds: readonly number[];
    views: readonly ViewRecord[];
    sheets: readonly SheetRecord[];
  };
}
export interface LayoutTarget {
  sheetKey: string;
  viewId: number;
  boundsIn: RectIn;
  centerIn: PointIn;
  basis: 'paper' | 'model-scale';
  scale: number | null;
  anchor: 'confirm-viewport-box' | 'resolve-schedule-insertion-point';
  disposition: 'retain' | 'propose';
}
export type DryStep =
  | { kind: 'create-sheet'; ref: string; key: string; number: string; name: string;
      titleBlockTypeId: number; intentHash: string }
  | { kind: 'place-view'; ref: string; key: string; sheetId: number | null;
      dependsOn: string | null; viewId: number; layout: LayoutTarget };
export type PlanProblem = { code: string; sheetKey?: string; viewId?: number };
export interface StarterSheetSetPlan {
  mode: 'dry-plan';
  status: 'blocked' | 'planned' | 'unchanged';
  source: DocumentSnapshot;
  target: DocumentSnapshot;
  blockers: PlanProblem[];
  existing: { key: string; sheetId: number; disposition: 'retain' | 'resume' }[];
  layout: LayoutTarget[];
  steps: DryStep[];
  rollback: {
    ref: string;
    scope: 'new-placement-only' | 'new-sheet-only';
    requires: 'committed-id-and-unchanged-owned-state';
    uncertain: 'stop-and-reconcile-isolated-checkpoint';
  }[];
  verification: {
    required: string[];
    indexes: { viewId: number; observedOrder: 'unknown' | 'different' | 'matches' }[];
    cropChecks?: PlanCropReview[];
    paperFit?: 'fits-supplied-boxes' | 'not-established';
  };
  publication: {
    allowed: false;
    state: 'not-issued';
    pages: SheetRow[];
    requiredEvidence: string[];
  };
}
type Size = { width: number; height: number; scale: number | null };
type Block = (code: string, key?: string, viewId?: number) => void;
const present = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && !/[\u0000-\u001f\u007f]/u.test(value);
const id = (n: number) => Number.isSafeInteger(n) && n > 0;
const positive = (n: number) => Number.isFinite(n) && n > 0;
const distance = (n: number) => Number.isFinite(n) && n >= 0;
const keyOf = (s: string) => s.normalize('NFKC').trim().toUpperCase();
const rowOf = (s: SheetRow) => ({ number: s.number.trim(), name: s.name.trim().toUpperCase() });
const unique = <T>(xs: readonly T[]) => new Set(xs).size === xs.length;
const snapshot = (s: DocumentSnapshot) => ({ documentKey: s?.documentKey ?? '', revision: s?.revision ?? '' });
const aPoint = (p: PointIn) => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
// Sub-nanoinch arithmetic tolerance for center-to-edge reconstruction only.
const EPS = 1e-10;
const inBounds = (r: RectIn, plate: RectIn) =>
  r.left >= plate.left-EPS && r.bottom >= plate.bottom-EPS && r.right <= plate.right+EPS && r.top <= plate.top+EPS;
const validRect = (r: RectIn) => !!r && distance(r.left) && distance(r.bottom)
  && positive(r.right) && positive(r.top) && r.left < r.right && r.bottom < r.top;
const role = (s: SheetRequest, vs: ViewRecord[]) =>
  (s.purpose === 'cover' && vs.some(v => ['drafting','legend','3d'].includes(v.kind))) ||
  (s.purpose === 'index' && vs.some(v => v.kind === 'sheet-list')) ||
  (s.purpose === 'plan' && vs.some(v => v.kind === 'plan'));

function sizeOf(v: ViewRecord): Size | undefined {
  const f = v.footprint;
  if (!f || typeof f !== 'object') return;
  if ('paperWidthIn' in f || 'paperHeightIn' in f) {
    if ('scale' in f || 'modelWidthFt' in f || 'modelHeightFt' in f) return;
    if ('paperWidthIn' in f && 'paperHeightIn' in f && positive(f.paperWidthIn) && positive(f.paperHeightIn))
      return { width: f.paperWidthIn, height: f.paperHeightIn, scale: null };
    return;
  }
  if (v.kind !== 'plan' || !positive(f.modelWidthFt) || !positive(f.modelHeightFt) || !id(f.scale)
    || !distance(f.extraWidthIn) || !distance(f.extraHeightIn)) return;
  const width = f.modelWidthFt * 12 / f.scale + f.extraWidthIn;
  const height = f.modelHeightFt * 12 / f.scale + f.extraHeightIn;
  if (positive(width) && positive(height)) return { width, height, scale: f.scale };
}

const exactFields = (v: unknown, keys: string[]) => !!v && typeof v==='object' && !Array.isArray(v) &&
  Object.keys(v).length===keys.length && keys.every(k=>Object.hasOwn(v,k));

// Remove machine round-off at coincident boundaries. No model clearance
// allowance or reliability tolerance is assumed.
function cropSlack(a: number, b: number) {
  const limit=Math.min(1e-10,4*Number.EPSILON*Math.max(Math.abs(a),Math.abs(b)));
  return Math.abs(a-b)<=limit ? 0 : a-b;
}

/** A string is an invalid input. A valid check can still block the layout. */
export function reviewPlanCrop(v: ViewRecord): PlanCropReview | string | undefined {
  if ('modelWidthFt' in v || 'modelHeightFt' in v) return 'model-dimensions-in-footprint-only';
  if (!('cropCheck' in v)) return;
  if (v.kind!=='plan') return 'crop-check-plan-required';
  const c=v.cropCheck, f=v.footprint;
  if (!c || !exactFields(c,['requiredFt','originFt'])) return 'invalid-crop-check';
  if (!f || typeof f!=='object' || !('modelWidthFt' in f) || !sizeOf(v)) return 'crop-model-footprint-required';
  const r=c.requiredFt, o=c.originFt;
  if (!exactFields(r,['left','bottom','right','top']) ||
      ![r.left,r.bottom,r.right,r.top].every(Number.isFinite) ||
      !positive(r.right-r.left) || !positive(r.top-r.bottom)) return 'invalid-crop-requirement';
  const spanSlackFt: PlanCropReview['spanSlackFt']=[
    cropSlack(f.modelWidthFt,r.right-r.left),cropSlack(f.modelHeightFt,r.top-r.bottom)
  ];
  let edgeSlackFt: PlanCropReview['edgeSlackFt']=null;
  if (o!==null) {
    if (!exactFields(o,['x','y']) || !aPoint(o)) return 'invalid-crop-origin';
    const right=o.x+f.modelWidthFt, top=o.y+f.modelHeightFt;
    edgeSlackFt=[cropSlack(r.left,o.x),cropSlack(r.bottom,o.y),cropSlack(right,r.right),cropSlack(top,r.top)];
    if (!(right>o.x && top>o.y) || !edgeSlackFt.every(Number.isFinite)) return 'invalid-crop-extents';
  }
  const status = spanSlackFt.some(d=>d<0) ? 'span-too-small' : !edgeSlackFt ? 'origin-unresolved' :
    edgeSlackFt.some(d=>d<0) ? 'offset-clipped' : 'contains-required';
  return {viewId:v.id,status,spanSlackFt,edgeSlackFt};
}

function canFit(box: RectIn, area: RectIn, occupied: LayoutTarget[], gap: number): boolean {
  return box.left < box.right && box.bottom < box.top && inBounds(box, area) && occupied.every(({ boundsIn: b }) =>
    box.right + gap <= b.left+EPS || b.right + gap <= box.left+EPS ||
    box.top + gap <= b.bottom+EPS || b.top + gap <= box.bottom+EPS);
}

/** Largest-first then top-left, allowing only unrotated footprints. A failed
 * search asks for a revised layout. It cannot prove packing is impossible. */
function fit(size: Size, area: RectIn, occupied: LayoutTarget[], gap: number): RectIn | undefined {
  const xs = new Set([area.left, area.right - size.width]);
  const ys = new Set([area.top, area.bottom + size.height]);
  for (const {boundsIn: b} of occupied) {
    xs.add(b.left - gap - size.width); xs.add(b.right + gap);
    ys.add(b.bottom - gap); ys.add(b.top + gap + size.height);
  }
  const lefts = [...xs].sort((a,b) => a-b);
  for (const top of [...ys].sort((a,b) => b-a)) for (const left of lefts) {
    const box = {left, top, right:left + size.width, bottom:top - size.height};
    if (canFit(box, area, occupied, gap)) return box;
  }
}

/** Revision-independent across self-created target changes. Complete fresh
 * observations still have to match the current target revision on every run. */
function intent(input: StarterSheetSetInput, sheet: SheetRequest, views: ViewRecord[], tb: TitleBlockSpec) {
  const u = tb.usableIn;
  const identity = [
    'starter-sheet/v1', input.source.documentKey, input.source.revision, input.target.documentKey,
    input.target.templateRef, tb.typeId, tb.orientation, tb.widthIn, tb.heightIn,
    u.left,u.bottom,u.right,u.top,input.standards.gapIn,
    sheet.key, sheet.purpose, rowOf(sheet), views.map(v => {
      const f=v.footprint!;
      const base=[v.id,v.kind,'scale' in f
        ? [f.modelWidthFt,f.modelHeightFt,f.scale,f.extraWidthIn,f.extraHeightIn] : [f.paperWidthIn,f.paperHeightIn]];
      if (!v.cropCheck) return base;
      const {requiredFt:r,originFt:o}=v.cropCheck;
      return [...base,['crop/v1',r.left,r.bottom,r.right,r.top,o && [o.x,o.y]]];
    })
  ];
  return createHash('sha256').update(JSON.stringify(identity)).digest('hex');
}

function inspect(input: StarterSheetSetInput, block: Block): TitleBlockSpec | undefined {
  const {source,target,standards,inventory,sheets} = input;
  if (!present(source?.documentKey) || !present(source?.revision)) block('source-identity-required');
  if (!present(target?.documentKey) || !present(target?.revision)) block('target-identity-required');
  if (present(source?.documentKey) && present(target?.documentKey) &&
      keyOf(source.documentKey) === keyOf(target.documentKey)) block('separate-target-required');
  if (!present(standards?.templateRef) || !present(target?.templateRef) ||
      target.templateRef !== standards.templateRef) block('target-template-unverified');
  if (!inventory || inventory.complete !== true || inventory.documentKey !== target?.documentKey ||
      inventory.revision !== target?.revision) block('fresh-complete-inventory-required');
  if (inventory?.unresolvedOperations !== undefined && inventory.unresolvedOperations !== 0) block('reconcile-unresolved-operations');
  if (!distance(standards?.gapIn)) block('page-gap-required');
  const tb = standards?.titleBlock;
  if (!tb || !id(tb.typeId) || !Array.isArray(inventory?.titleBlockTypeIds)
      || !inventory?.titleBlockTypeIds.includes(tb.typeId)) block('confirmed-title-block-required');
  if (tb) {
    if (!positive(tb.widthIn) || !positive(tb.heightIn) || !validRect(tb.usableIn) ||
        tb.usableIn.right > tb.widthIn || tb.usableIn.top > tb.heightIn) block('invalid-page-bounds');
    const orientationOK = (tb.orientation === 'portrait' && tb.heightIn > tb.widthIn) ||
      (tb.orientation === 'landscape' && tb.widthIn > tb.heightIn);
    if (!orientationOK) block('confirmed-orientation-required');
  }
  if (!Array.isArray(sheets) || !sheets.length) block('sheet-requests-required');
  if (!Array.isArray(inventory?.views) || !Array.isArray(inventory?.sheets) ||
      !Array.isArray(inventory?.titleBlockTypeIds)) block('inventory-collections-required');
  return tb ?? undefined;
}

export function planStarterSheetSet(input: StarterSheetSetInput): StarterSheetSetPlan {
  const result: StarterSheetSetPlan = {
    mode:'dry-plan',status:'blocked',
    source:snapshot(input?.source),target:snapshot(input?.target),
    blockers:[],existing:[],layout:[],steps:[],rollback:[],
    verification:{
      required:[
        'confirm-source-link-transform-level-and-target-template',
        'confirm-owned-target-checkpoint-and-fresh-revision-before-each-change',
        'verify-view-kind-template-scale-crop-and-overlay-visibility',
        'confirm-title-block-type-instance-origin-usable-area-and-orientation',
        'check-native-addability-and-reconcile-unknown-effects-before-replanning',
        'read-back-exact-created-ids-numbers-names-and-placement-extents',
        'inspect-rendered-crops-labels-overlap-and-title-block-clearances',
        'compare-sheet-list-membership-field-values-and-order-to-requested-pages'
      ],
      indexes:[]
    },
    publication:{
      allowed:false,state:'not-issued',pages:[],
      requiredEvidence:[
        'explicit-scope-and-ordered-page-selection',
        'independent-post-write-file-identity-size-hash-and-page-count',
        'page-by-page-number-title-index-and-visual-review',
        'separate-human-release-decision'
      ]
    }
  };
  const block: Block = (code,sheetKey,viewId) => {
    result.blockers.push({code,...(sheetKey ? {sheetKey} : {}),...(viewId !== undefined ? {viewId} : {})});
  };
  if (!input) { block('input-required');return result; }
  const tb = inspect(input,block);
  if (!tb || result.blockers.length) return result;
  const {inventory,sheets,standards} = input;
  const ownedSheets = new Map<string,SheetRecord>();
  const views = new Map<number,ViewRecord>();
  const ids = new Set<number>();
  const numbers = new Set<string>(), keys = new Set<string>();
  const uses = new Map<number,Set<number>>();
  const claims = new Set<number>();
  const needIndex = sheets.some(s => Array.isArray(s?.viewIds) &&
    s.viewIds.some(viewId => inventory.views.some(v => v?.id === viewId && v.kind === 'sheet-list')));
  for (const typeId of inventory.titleBlockTypeIds) {
    if (!id(typeId) || ids.has(typeId)) block('ambiguous-title-block-type');
    ids.add(typeId);
  }
  for (const v of inventory.views) {
    if (!v || !id(v.id) || ids.has(v.id)) {block('ambiguous-view-identity');continue;}
    ids.add(v.id);views.set(v.id,v);
  }
  for (const s of inventory.sheets) {
    if (!s || !id(s.id) || ids.has(s.id) || !present(s.number) || !present(s.name) || !Array.isArray(s.placements)) {
      block('incomplete-sheet-observation');continue;
    }
    ids.add(s.id);
    const num = keyOf(s.number);
    if (ownedSheets.has(num)) block('ambiguous-existing-number');
    ownedSheets.set(num,s);
    for (const placement of s.placements) {
      const viewId = placement?.viewId;
      if (!id(viewId) || !views.has(viewId) || !aPoint(placement.centerIn)) {
        block('incomplete-placement-observation');continue;
      }
      const locations = uses.get(viewId) ?? new Set<number>();
      if (locations.has(s.id)) block('duplicate-existing-placement',undefined,viewId);
      locations.add(s.id);uses.set(viewId,locations);
    }
  }
  for (const s of sheets) {
    if (!s || !present(s.key) || !present(s.name) || !present(s.number) || !Array.isArray(s.viewIds) ||
        !s.viewIds.length || !s.viewIds.every(id)) { block('incomplete-sheet-request');continue; }
    if (keys.has(keyOf(s.key))) block('duplicate-request-key',s.key);
    if (numbers.has(keyOf(s.number))) block('duplicate-request-number',s.key);
    if (!unique(s.viewIds)) block('duplicate-request-placement',s.key);
    keys.add(keyOf(s.key));numbers.add(keyOf(s.number));
    result.publication.pages.push(rowOf(s));
  }
  if (result.blockers.length) { result.publication.pages = [];return result; }
  const creates: DryStep[] = [], placements: DryStep[] = [];
  const cropBlocks: PlanProblem[] = [];
  for (const [i,s] of sheets.entries()) {
    const wanted = rowOf(s);
    const match = ownedSheets.get(keyOf(s.number));
    if (match && (match.placeholder === true || match.number.trim() !== wanted.number ||
        match.name.trim() !== wanted.name || match.titleBlockTypeId !== tb.typeId)) {
      block('sheet-number-conflict',s.key);continue;
    }
    if (match && needIndex && match.appearsInSheetList === false) {
      block('sheet-excluded-from-index',s.key);continue;
    }
    if (match?.placements.some(p => !s.viewIds.includes(p.viewId))) {
      block('unrequested-content-on-sheet',s.key);continue;
    }
    const requested: ViewRecord[] = [];
    for (const viewId of s.viewIds) {
      const v = views.get(viewId);
      if (!v || v.isTemplate === true ||
          !['plan','drafting','legend','schedule','sheet-list','3d'].includes(v.kind)) {
        block('eligible-view-required',s.key,viewId);continue;
      }
      const crop=reviewPlanCrop(v);
      if (typeof crop==='string') {block(crop,s.key,viewId);continue;}
      if (!sizeOf(v)) {block('verified-footprint-required',s.key,viewId);continue;}
      if (crop) {
        (result.verification.cropChecks ??= []).push(crop);
        if (crop.status!=='contains-required') cropBlocks.push({code:'crop-'+crop.status,sheetKey:s.key,viewId});
      }
      const elsewhere = [...(uses.get(viewId) ?? [])].some(sheetId=>sheetId!==match?.id);
      if (v.kind !== 'legend' && (elsewhere || claims.has(viewId))) {
        block('view-already-assigned',s.key,viewId);continue;
      }
      claims.add(viewId);requested.push(v);
      if (v.kind === 'sheet-list') {
        const rows = v.indexRows;
        const exact = Array.isArray(rows) && rows.length === sheets.length && result.publication.pages.every((r,n) =>
          rows[n]?.number === r.number && rows[n]?.name === r.name);
        result.verification.indexes.push({viewId,observedOrder:rows == null ? 'unknown' : exact ? 'matches' : 'different'});
      }
    }
    if (requested.length !== s.viewIds.length) continue;
    if (!role(s,requested)) {block('view-kind-does-not-serve-purpose',s.key);continue;}
    const intentHash = intent(input,s,requested,tb);
    if (inventory.sheets.some(row=>row.id!==match?.id && row.priorCreation?.confirmed===true &&
        row.priorCreation.documentKey===input.target.documentKey &&
        (row.priorCreation.intentHash===intentHash || row.priorCreation.key===s.key))) {
      block('previous-sheet-identity-drift',s.key);continue;
    }
    const pending = requested.filter(v=>!match?.placements.some(p=>p.viewId===v.id));
    if (match && pending.length) {
      const receipt = match.priorCreation;
      if (receipt?.confirmed !== true || receipt.documentKey !== input.target.documentKey ||
          receipt.sheetId !== match.id || (receipt.key!==undefined && receipt.key!==s.key) || receipt.intentHash !== intentHash) {
        block('verified-restart-receipt-required',s.key);continue;
      }
    }
    const createRef = 'sheet-'+(i+1);
    if (!match) creates.push({kind:'create-sheet',ref:createRef,key:s.key,...wanted,titleBlockTypeId:tb.typeId,intentHash});
    else result.existing.push({key:s.key,sheetId:match.id,disposition:pending.length?'resume':'retain'});
    const occupied: LayoutTarget[] = [];
    const remember = (v: ViewRecord, size: Size, boundsIn: RectIn, disposition: LayoutTarget['disposition']) => {
      const centerIn = { x:boundsIn.left+(boundsIn.right-boundsIn.left)/2, y:boundsIn.bottom+(boundsIn.top-boundsIn.bottom)/2 };
      const target:LayoutTarget = {
        sheetKey:s.key,viewId:v.id,boundsIn,centerIn,scale:size.scale,basis:size.scale?'model-scale':'paper',
        anchor:['schedule','sheet-list'].includes(v.kind)?'resolve-schedule-insertion-point':'confirm-viewport-box',
        disposition
      };
      occupied.push(target);result.layout.push(target);
      return target;
    };
    for (const p of match?.placements ?? []) {
      const v = views.get(p.viewId)!;
      const size = sizeOf(v)!;
      const bounds = {
        left:p.centerIn.x-size.width/2,right:p.centerIn.x+size.width/2,
        bottom:p.centerIn.y-size.height/2,top:p.centerIn.y+size.height/2
      };
      if (!canFit(bounds,tb.usableIn,occupied,standards.gapIn)) block('observed-placement-conflict',s.key,p.viewId);
      else remember(v,size,bounds,'retain');
    }
    const ordered = pending.map(v=>({v,size:sizeOf(v)!})).sort((a,b) =>
      b.size.width*b.size.height-a.size.width*a.size.height || a.v.id-b.v.id);
    for (const {v,size} of ordered) {
      const box = fit(size,tb.usableIn,occupied,standards.gapIn);
      if (!box) {block('no-safe-layout-found',s.key,v.id);continue;}
      const layout = remember(v,size,box,'propose');
      placements.push({kind:'place-view',ref:createRef+'-view-'+v.id,key:s.key,sheetId:match?.id ?? null,
        dependsOn:match?null:createRef,viewId:v.id,layout});
    }
  }
  // Assess supplied paper boxes independently, then suppress all steps and pages
  // for every undersized, unlocated or clipped crop, including retained views.
  if (result.verification.cropChecks) {
    result.verification.paperFit=result.blockers.length ? 'not-established' : 'fits-supplied-boxes';
    result.blockers.push(...cropBlocks);
  }
  if (result.blockers.length) {
    result.layout=[];result.existing=[];result.publication.pages=[];
    return result;
  }
  result.steps = [...creates,...placements];
  result.status = result.steps.length ? 'planned' : 'unchanged';
  result.rollback = result.steps.slice().reverse().map(step=>({
    ref:step.ref,
    scope:step.kind==='place-view'?'new-placement-only':'new-sheet-only',
    requires:'committed-id-and-unchanged-owned-state',
    uncertain:'stop-and-reconcile-isolated-checkpoint'
  }));
  return result;
}

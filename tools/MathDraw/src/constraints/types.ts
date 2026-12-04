import type {ExactCertificate,ExactFamily} from './exactSystem';
import type { Vec3,DrawingDocument } from "../types";

export type ConstraintMode="spatial"|"plane"|"coordinate";
export interface PlanarUnknown {
  id:string;object:string;field:string;initial:number;min?:number;max?:number;
}
export interface PlanarEquation {id:string;source:string;enabled:boolean}
export interface PlanarContext {
  /** Source definitions, not a second scene. Objects retain these IDs on commit. */
  document:DrawingDocument;unknowns:PlanarUnknown[];equations:PlanarEquation[];
  /** Known during each solve; user changes trigger a new solve, not extra DOF. */
  inputs?:{object:string;fields:string[]}[];
  absorbedSets?:string[];
  inheritedConditions?:Condition[];
  inheritedCurves?:ConstraintCurve[];
  automaticSearch?:boolean;
  searchScale?:number;
  searchBounds?:Record<string,{xMin?:number;xMax?:number;yMin?:number;yMax?:number}>;
}
export interface AlgebraicValue {polynomial:string[];interval:[number,number];rationalInterval?:[string,string];approximate:number;expression?:string}

export const constraintKinds = ["pointLineDistance","pointPlaneDistance","distance","equal","ratio","lineAngle","vertexAngle","linePlaneAngle","planePlaneAngle","dihedral",
  "parallel","perpendicular","collinear","onSegment","onLine","onRay","division","coplanar","quadrilateral","trapezoid","parallelogram","rectangle","rhombus","square","prism","pyramid","frustum","regularPolygon","cube",
  "scalarEquation","vectorRelation","vectorDot","convexPolygon","congruent","similar",
  "area","volume","circumradius","concyclic","cospherical","onCurve","diameter","cylinder","cone","coneFrustum","sphere"] as const;
export type ConstraintKind = typeof constraintKinds[number];
export type VolumeShape="prism"|"pyramid"|"frustum"|"cylinder"|"cone"|"coneFrustum";
export interface ConstraintCurve {
  id:string; name:string; type:"circle"|"ellipse";
  method:"centerPoint"|"centerRadius"|"threePoint"|"foci";
  points:string[]; plane?:string[]; normalAxis?:[string,string]; radiusSegment?:[string,string]; solid?:string; value?:number; valueSource?:string;
}
export interface Condition { id: string; kind: ConstraintKind; refs: string[][]; value?: number; alternateValue?: number; coefficients?:number[];coefficientSources?:string[]; solid?:VolumeShape; curve?:string; enabled: boolean; source: string }
export interface ConstraintProblem { recognition?:import('../recognition/types').RecognizedQuestion;points: string[]; segments: [string,string][]; conditions: Condition[]; curves?:ConstraintCurve[];mode?:ConstraintMode;planar?:PlanarContext }
export interface Pose { origin: Vec3; x: Vec3; y: Vec3; z: Vec3 }
export const identityPose = (): Pose => ({origin:[0,0,0],x:[1,0,0],y:[0,1,0],z:[0,0,1]});
export type Positions = Record<string,Vec3>;
export interface SpatialLocus {
  point: string; kind: "line"|"segment"|"circle"|"plane"|"sphere"|"sampled"|"conic";
  origin: Vec3; u: Vec3; v: Vec3; radius: number;
  paths?: Vec3[][]; complete: boolean;
  /** Exact implicit equation; finite parameter range is for rendering only. */
  conic?:{equation:string;x:string;y:string;min:number;max:number;closed:boolean;components?:{x:string;y:string;min:number;max:number}[]};
}
export interface SolutionBranch {
  /** Intrinsic shape DOF, excluding an overall translation/rotation. */
  positions: Positions; rigid: string[][]; reference: string[]; dof: number;
  loci: SpatialLocus[]; residual: number;
  rigidityPending?: boolean;
  /** Motion allowed by the chosen fixed reference, separate from shape DOF. */
  motionDof?:number;
  /** True when the user chose the fixed points for this configuration. */
  explicitReference?:boolean;
  mobility?:{version:1|2;linear:number;removed:number;checked:boolean};
  /** Numeric unknown IDs with local motion under the current reference (Worker analysis). */
  adjustableValues?:string[];
  /** Free numeric inputs of a validated forward construction, with all original guards retained. */
  constructionParameters?:string[];
  values?:Record<string,number>;
  exactValues?:Record<string,AlgebraicValue>;
  exactCertificate?:ExactCertificate;
}
export interface ConstraintResult {
  /** Bounded audit of independent variables, eliminated definitions and domains. */
  modelSummary?:{independent:string[];eliminated:string[];equations:string[];domains:string[];unresolved:string[]};
  exactAnalysis?:{state:'finite'|'family'|'unresolved';certified:boolean;totalSolutions:number;reducedVariables:number;reason?:string;reasonCode?:string;family?:ExactFamily;solutions?:ExactCertificate[]};
  method?: "construction"|"hybrid"|"numerical";
  precision?:"construction"|"algebraic"|"approximate";
  constructionSteps?: string[];
  approximationReason?: string;
  branches: SolutionBranch[]; complete: boolean; attempts: number; elapsed: number;
  diagnostics: string[]; status: "solved"|"notFound"|"contradiction";
}
export interface SolveRequest {
  id: number; problem: ConstraintProblem; budget?: number; previous?: ConstraintResult;
  move?: {point:string; target:Vec3; branch:number}; seed?: number;
  reference?: {branch:number; points:string[]; explicit?:boolean};
  inputReference?: {branch:number};
  parameter?: {variable:string;target:number;branch:number};
  trace?:{point:string;branch:number};
  refreshMobility?:boolean;
  /** Starting guesses only: never accepted without verifying the new problem. */
  seeds?:Positions[];
  seedValues?:Record<string,number>[];
}
export interface SolveResponse { id: number; result?: ConstraintResult; error?: string }

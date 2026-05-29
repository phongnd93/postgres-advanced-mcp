export interface ExplainNode {
  "Node Type": string;
  "Total Cost": number;
  "Actual Total Time"?: number;
  "Actual Rows"?: number;
  "Actual Loops"?: number;
  Plans?: ExplainNode[];
  [key: string]: unknown;
}

export interface ExplainResult {
  plan: ExplainNode;
  planningTime: number;
  executionTime: number;
  triggers: unknown[];
}

export interface IndexSuggestion {
  table: string;
  columns: string[];
  indexType: string;
  reason: string;
  estimatedImprovement: string;
  createStatement: string;
}

export interface SchemaObject {
  schemaName: string;
  tableName: string;
  columnName: string;
  dataType: string;
  isNullable: string;
  columnDefault: string | null;
}

export interface SchemaIndex {
  schemaName: string;
  tableName: string;
  indexName: string;
  indexDef: string;
}

export interface SchemaConstraint {
  schemaName: string;
  tableName: string;
  constraintName: string;
  constraintType: string;
  constraintDef: string;
}

export interface SchemaDiff {
  missingTables: string[];
  extraTables: string[];
  missingColumns: Array<{ table: string; column: string; definition: string }>;
  extraColumns: Array<{ table: string; column: string }>;
  typeChanges: Array<{ table: string; column: string; from: string; to: string }>;
  missingIndexes: Array<{ table: string; index: string; definition: string }>;
  extraIndexes: Array<{ index: string }>;
  migrationSql: string;
}

export interface LockInfo {
  pid: number;
  username: string;
  database: string;
  relation: string;
  lockType: string;
  lockMode: string;
  granted: boolean;
  query: string;
  queryStart: string;
  waitStart: string | null;
  blockingPids: number[];
}

export interface BloatEstimate {
  schemaName: string;
  tableName: string;
  tableSize: string;
  tableBloatPercent: number;
  tableBloatSize: string;
  indexSize: string;
  indexBloatPercent: number;
  indexBloatSize: string;
  totalSize: string;
  lastVacuum: string | null;
  lastAutovacuum: string | null;
  deadTuples: number;
  liveTuples: number;
  recommendation: string;
}

import { invoke } from '@tauri-apps/api/core';

export type UsageProfile = 'NORMAL' | 'SEVERE' | 'UNKNOWN';
export type ActionType = 'REPLACEMENT' | 'FLUID_CHANGE' | 'FLUID_TOP_UP' | 'FLUID_EXISTING_FILL' | 'INSPECTION' | 'REPAIR' | 'LUBRICATION';
export type FluidOperation = 'FULL_CHANGE' | 'TOP_UP' | 'EXISTING_FILL';
export type FluidContents = 'COOLANT_PRODUCT' | 'COOLANT_WATER_MIXTURE' | 'WATER_ONLY' | 'MIXED_OR_UNCERTAIN' | 'UNKNOWN';
export type ProductForm = 'CONCENTRATE' | 'READY_TO_USE' | 'UNKNOWN' | 'NOT_APPLICABLE';
export type WaterType = 'DEMINERALIZED' | 'TAP' | 'OTHER' | 'UNKNOWN' | 'NOT_APPLICABLE';
export type ConcentrationBasis = 'PRODUCT' | 'RESULTING_FILL' | 'ADDED_MIXTURE';
export type FluidDetails = { operation: FluidOperation; contents: FluidContents; product: string | null; productForm: ProductForm; concentrationPercent: number | null; concentrationBasis: ConcentrationBasis | null; waterType: WaterType; waterDetails: string | null; amount: number | null; amountUnit: string | null; observations: string | null; evidenceReference: string | null; source: string | null; confidence: string | null };
export type EntityType = 'VEHICLE' | 'ODOMETER_READING' | 'MAINTENANCE_EVENT' | 'MAINTENANCE_ACTION' | 'BASELINE_DECLARATION' | 'USER_REFERENCE' | 'COOLANT_COMPARISON';
export type Precision = 'EXACT' | 'APPROXIMATE' | 'UNKNOWN';
export type IpcError = { code: string; field: string | null; message: string };
export type VehicleTemplate = { templateId: string; version: number; make: string; model: string; modelYear: number; engine: string; body: string; market: string; variant: string; assetId: string | null; reviewStatus: 'DRAFT' | 'VERIFIED' | 'REJECTED' };
export type Vehicle = { vehicleId: string; nickname: string; templateId: string; templateVersion: number; usageProfile: UsageProfile | null; createdAt: string; revision: number };
export type ComponentCounts = { total: number; tracked: number; due: number; unknown: number };
export type VehicleSummary = { vehicle: Vehicle; template: VehicleTemplate; latestKm: number; readingDate: string; componentCounts: ComponentCounts };
export type Component = { vehicleComponentId: string; vehicleId: string; componentDefinitionId: string; templateVersion: number };
export type ComponentDefinition = { componentDefinitionId: string; templateId: string; templateVersion: number; parentId: string | null; system: string; displayName: string; position: string | null; meshIds: string[]; applicability: string };
export type Reading = { readingId: string; vehicleId: string; readingDate: string; km: number; createdAt: string; revision: number };
export type MaintenanceEvent = { eventId: string; vehicleId: string; serviceDate: string; km: number; costCents: number | null; notes: string | null; evidenceReference: string | null; createdAt: string; revision: number };
export type Measurement = { testName: string; method: string; value: number; unit: string; conditions: string | null; evidenceReference: string | null; confidence: string; group: string | null; fillPeriod: string | null; additions: string | null };
export type MaintenanceAction = { actionId: string; eventId: string; vehicleComponentId: string; type: ActionType; findings: string | null; baselinePrecision: Precision; ruleId: string | null; ruleVersion: number | null; fluidDetails?: FluidDetails | null; measurement?: Measurement | null };
export type Baseline = { baselineId: string; vehicleComponentId: string; purpose: 'INSTALLATION' | 'SERVICE' | 'COOLANT_FULL_CHANGE'; date: string | null; km: number | null; precision: Precision; origin: 'USER_DECLARATION' | 'MAINTENANCE_ACTION'; createdAt: string; revision: number };
export type ReferenceRule = { ruleId: string; version: number; componentDefinitionId: string; strategy: Strategy; intervalKm: number | null; intervalMonths: number | null; resetActions: ActionType[]; usageProfile: UsageProfile; sourceId: string | null; evidenceClass: EvidenceClass; reviewStatus: 'DRAFT' | 'VERIFIED' | 'REJECTED'; conditions: string | null };
export type EvidenceClass = 'OFFICIAL' | 'TECHNICAL_ESTIMATE' | 'USER_ASSUMPTION' | 'UNKNOWN';
export type Strategy = 'OFFICIAL_INTERVAL' | 'THEORETICAL_LIFESPAN' | 'INSPECTION' | 'UNKNOWN';
export type Source = { sourceId: string; title: string; urlOrDocumentId: string; sectionOrPage: string | null; variant: string | null; conditions: string | null; retrievedOn: string; evidenceClass: EvidenceClass; reviewStatus: 'DRAFT' | 'VERIFIED' | 'REJECTED'; notes: string | null };
export type ProjectionService = { action: MaintenanceAction; serviceDate: string; km: number };
export type EffectiveBaseline = { date: string | null; km: number | null; precision: Precision; declaration: Baseline | null; action: ProjectionService | null };
export type Projection = { vehicleComponentId: string; asOfDate: string; trackingState: 'UNKNOWN' | 'ESTIMATED' | 'TRACKED'; scheduleState: 'UNKNOWN' | 'NOT_DUE' | 'DUE_SOON' | 'DUE' | 'OVERDUE' | 'INSPECTION_REQUIRED'; strategy: Strategy; baseline: Baseline | null; scheduleBaseline: EffectiveBaseline | null; evidenceClass: EvidenceClass; mileageIsStale: boolean; reference: ReferenceRule | null; userReference: { referenceId: string; vehicleComponentId: string; lifespanKm: number; createdAt: string; revision: number } | null; source: Source | null; latestReading: Reading | null; latestService: ProjectionService | null; latestInspection: ProjectionService | null; progress: number | null; distanceRemainingKm: number | null; daysRemaining: number | null; dueDate: string | null; partialCoverage: boolean; coolantHistory?: { fullChange: EffectiveBaseline | null; elapsedDays: number | null; elapsedKm: number | null } | null };
export type ReplacementValues = { nickname: string; usageProfile: UsageProfile | null } | { readingDate: string; km: number } | { serviceDate: string; km: number; costCents: number | null; notes: string | null; evidenceReference: string | null } | { vehicleComponentId: string; type: ActionType; findings: string | null; baselinePrecision: Precision; ruleId: string | null; ruleVersion: number | null; fluidDetails?: FluidDetails | null; measurement?: Measurement | null } | { purpose: 'INSTALLATION' | 'SERVICE' | 'COOLANT_FULL_CHANGE'; date: string | null; km: number | null; precision: Precision; origin: 'USER_DECLARATION' | 'MAINTENANCE_ACTION' } | { lifespanKm: number };
export type TirePosition = 'FL' | 'FR' | 'RL' | 'RR';
export type TireAssignment = { position: TirePosition; vehicleComponentId: string };
export type TireAssignmentState = { vehicleId: string; revision: number; assignments: TireAssignment[] };
export type TireRotation = { rotationId: string; vehicleId: string; rotationDate: string; km: number; notes: string | null; revision: number; assignmentRevision: number; before: TireAssignment[]; after: TireAssignment[] };
export type RecordTireRotationRequest = { vehicleId: string; expectedRevision: number; rotationDate: string; km: number; notes?: string | null; before: TireAssignment[]; after: TireAssignment[] };
export type CoolantReference = { name: string; vehicleComponentId: string; intervalKm: number | null; intervalMonths: number | null };
export type StoredCoolantComparison = { id: string; reference: CoolantReference; revision: number };
export type CoolantInterval = { targetKm: number | null; remainingKm: number | null; targetDate: string | null; remainingDays: number | null; distancePercent: number | null; calendarPercent: number | null; consumedPercent: number | null; partialCoverage: boolean; state: Projection['scheduleState'] };
export type CoolantEligibility = 'NO_RULE' | 'RULE_MISMATCH' | 'MISSING_FULL_CHANGE' | 'FILL_MISMATCH' | 'AMBIGUOUS_ADDITION' | 'INCOMPATIBLE_ADDITION' | 'APPLICABLE' | 'UNREPRESENTABLE';
export type CoolantProjection = { eligibility: CoolantEligibility; fill: ProjectionService | null; additions: ProjectionService[]; history: NonNullable<Projection['coolantHistory']>; readingDate: string | null; mileageIsStale: boolean; official: CoolantInterval | null; officialRule: ReferenceRule | null; officialSource: Source | null; comparisons: { reference: CoolantReference; evidenceClass: EvidenceClass; interval: CoolantInterval; unrepresentable: boolean }[] };
type CoolantOwner = { vehicleId: string; componentId: string };
export type Contracts = {
  get_coolant_projection: [CoolantOwner & { asOfDate?: string | null }, CoolantProjection];
  list_coolant_comparisons: [CoolantOwner, StoredCoolantComparison[]];
  create_coolant_comparison: [CoolantOwner & { reference: CoolantReference; reason: string }, StoredCoolantComparison];
  update_coolant_comparison: [CoolantOwner & { comparisonId: string; revision: number; reference: CoolantReference; reason: string }, StoredCoolantComparison];
  remove_coolant_comparison: [CoolantOwner & { comparisonId: string; revision: number; reason: string }, null];
  tire_assignments: [{ vehicleId: string }, TireAssignmentState];
  tire_rotations: [{ vehicleId: string }, TireRotation[]];
  record_tire_rotation: [RecordTireRotationRequest, TireRotation];
  correct_tire_rotation: [{ rotationId: string; expectedRotationRevision: number; replacement: RecordTireRotationRequest; reason: string }, TireRotation];
  environment: [{}, { demo: boolean }];
  list_vehicles: [{}, { vehicles: VehicleSummary[] }];
  list_vehicle_templates: [{}, { templates: VehicleTemplate[] }];
  create_vehicle: [{ templateId: string; templateVersion: number; nickname: string; currentKm: number; readingDate: string; usageProfile?: UsageProfile | null }, { vehicle: VehicleSummary }];
  get_vehicle: [{ vehicleId: string }, { vehicle: VehicleSummary }];
  list_components: [{ vehicleId: string; system?: string | null; search?: string | null }, { components: { component: Component; definition: ComponentDefinition }[] }];
  get_component_projection: [{ vehicleComponentId: string; asOfDate?: string | null }, { projection: Projection }];
  get_vehicle_projections: [{ vehicleId: string; asOfDate?: string | null }, { projections: Projection[]; counts: ComponentCounts }];
  declare_baseline: [{ vehicleComponentId: string; purpose: 'INSTALLATION' | 'SERVICE' | 'COOLANT_FULL_CHANGE'; date: string | null; km: number | null; precision: Precision }, { baseline: Baseline }];
  set_user_reference: [{ vehicleComponentId: string; lifespanKm: number }, { userReference: NonNullable<Projection['userReference']> }];
  clear_user_reference: [{ vehicleComponentId: string }, Record<string, never>];
  record_odometer: [{ vehicleId: string; readingDate: string; kilometres: number }, { reading: Reading; vehicle: VehicleSummary }];
  record_maintenance: [{ vehicleId: string; serviceDate: string; kilometres: number; costCents?: number | null; notes?: string | null; evidenceReference?: string | null; actions: { vehicleComponentId: string; type: ActionType; findings?: string | null; baselinePrecision?: Precision | null; ruleId?: string | null; ruleVersion?: number | null; fluidDetails?: FluidDetails | null; measurement?: Measurement | null }[] }, { event: MaintenanceEvent; actions: MaintenanceAction[]; affectedComponentIds: string[] }];
  list_maintenance_history: [{ vehicleId: string; componentId?: string | null; actionType?: ActionType | null; fromDate?: string | null; toDate?: string | null; pagination?: { offset: number; limit: number } | null }, { entries: { event: MaintenanceEvent; actions: MaintenanceAction[] }[]; totals: { eventCount: number; costCents: number; eventsWithCost: number } }];
  correction_records: [{ vehicleId: string }, { readings: Reading[]; audits: { auditId: string; entityType: string; entityId: string; priorRevision: number; newRevision: number; priorValues: unknown; newValues: unknown; reason: string; correctedAt: string }[]; actions: { action: MaintenanceAction; revision: number }[]; baselines: Baseline[]; userReferences: NonNullable<Projection['userReference']>[] }];
  correct_record: [{ entityType: EntityType; entityId: string; expectedRevision: number; replacementValues: ReplacementValues; reason: string }, { revision: number; auditId: string; affectedEntityIds: string[] }];
  export_backup: [{}, { destination: string; schemaVersion: number; exportedAt: string } | null];
};

function call<K extends keyof Contracts>(name: K, request: Contracts[K][0]): Promise<Contracts[K][1]> {
  return invoke(name, { request });
}

export const commands = {
  getCoolantProjection: (request: Contracts['get_coolant_projection'][0]) => call('get_coolant_projection', request),
  listCoolantComparisons: (request: Contracts['list_coolant_comparisons'][0]) => call('list_coolant_comparisons', request),
  createCoolantComparison: (request: Contracts['create_coolant_comparison'][0]) => call('create_coolant_comparison', request),
  updateCoolantComparison: (request: Contracts['update_coolant_comparison'][0]) => call('update_coolant_comparison', request),
  removeCoolantComparison: (request: Contracts['remove_coolant_comparison'][0]) => call('remove_coolant_comparison', request),
  tireAssignments: (request: Contracts['tire_assignments'][0]) => call('tire_assignments', request),
  tireRotations: (request: Contracts['tire_rotations'][0]) => call('tire_rotations', request),
  recordTireRotation: (request: Contracts['record_tire_rotation'][0]) => call('record_tire_rotation', request),
  correctTireRotation: (request: Contracts['correct_tire_rotation'][0]) => call('correct_tire_rotation', request),
  environment: (request: Contracts['environment'][0]) => call('environment', request),
  listVehicles: (request: Contracts['list_vehicles'][0]) => call('list_vehicles', request),
  listVehicleTemplates: (request: Contracts['list_vehicle_templates'][0]) => call('list_vehicle_templates', request),
  createVehicle: (request: Contracts['create_vehicle'][0]) => call('create_vehicle', request),
  getVehicle: (request: Contracts['get_vehicle'][0]) => call('get_vehicle', request),
  listComponents: (request: Contracts['list_components'][0]) => call('list_components', request),
  getComponentProjection: (request: Contracts['get_component_projection'][0]) => call('get_component_projection', request),
  getVehicleProjections: (request: Contracts['get_vehicle_projections'][0]) => call('get_vehicle_projections', request),
  declareBaseline: (request: Contracts['declare_baseline'][0]) => call('declare_baseline', request),
  setUserReference: (request: Contracts['set_user_reference'][0]) => call('set_user_reference', request),
  clearUserReference: (request: Contracts['clear_user_reference'][0]) => call('clear_user_reference', request),
  recordOdometer: (request: Contracts['record_odometer'][0]) => call('record_odometer', request),
  recordMaintenance: (request: Contracts['record_maintenance'][0]) => call('record_maintenance', request),
  listMaintenanceHistory: (request: Contracts['list_maintenance_history'][0]) => call('list_maintenance_history', request),
  correctionRecords: (request: Contracts['correction_records'][0]) => call('correction_records', request),
  correctRecord: (request: Contracts['correct_record'][0]) => call('correct_record', request),
  exportBackup: (request: Contracts['export_backup'][0]) => call('export_backup', request),
};

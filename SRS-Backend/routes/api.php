<?php

use App\Http\Controllers\Auth\AuthController;
use App\Http\Controllers\UserController;
use App\Http\Controllers\EmployeeController;
use App\Http\Controllers\AttendanceController;
use App\Http\Controllers\EmployeeAssetController;
use App\Http\Controllers\ITAssetController;
use App\Http\Controllers\ClearanceReportController;
use App\Http\Controllers\LeaveRequestController;
use App\Http\Controllers\LeaveBalanceController;
use App\Http\Controllers\PrfController;
use App\Http\Controllers\PurchaseOrderController;
use App\Http\Controllers\IgiController;
use App\Http\Controllers\ProcurementRegistryController;
use App\Http\Controllers\SignatureController;
use App\Http\Controllers\SettingsController;
use App\Http\Controllers\LookupController;
use App\Http\Controllers\PositionController;
use App\Http\Controllers\PermissionController;
use App\Http\Controllers\TeamTransferController;
use App\Http\Controllers\AssignmentRuleController;
use App\Http\Controllers\ProjectController;
use App\Http\Controllers\IssuingSourceController;
use App\Http\Controllers\DisciplinaryCaseController;
use App\Http\Controllers\FleetCheckController;
use App\Http\Controllers\WithdrawalController;
use App\Http\Controllers\PublicHolidayController;
use App\Http\Controllers\MaintenanceTaskController;
use App\Http\Controllers\MaintenanceScheduleController;
use App\Http\Controllers\ProcurementMasterController;
use App\Http\Controllers\PushController;
use App\Http\Controllers\ResignationRequestController;
use App\Http\Controllers\InterventionShiftPlanController;
use App\Http\Controllers\CalendarEventController;
use App\Http\Controllers\NotificationController;
use App\Http\Controllers\IncidentReportController;
use App\Http\Controllers\ReleaseNoteController;
use App\Http\Controllers\ReleaseNoteReceiverController;
use App\Http\Controllers\InventoryItemController;
use Illuminate\Support\Facades\Route;

// ── Public ────────────────────────────────────────────────────────────────────
Route::post('/auth/login', [AuthController::class, 'login'])->middleware('throttle:login');

// ── Authenticated (all roles) ─────────────────────────────────────────────────
Route::middleware(['auth:sanctum', \App\Http\Middleware\ProtectFormSignatures::class])->group(function () {

    Route::get('/system/health', [\App\Http\Controllers\SystemHealthController::class, 'show']);

    // Incident reports: all users can submit; reviewers see and complete all reports.
    Route::get('/incident-reports', [IncidentReportController::class, 'index']);
    Route::post('/incident-reports', [IncidentReportController::class, 'store']);
    Route::get('/incident-reports/{incidentReport}', [IncidentReportController::class, 'show']);
    Route::post('/incident-reports/{incidentReport}', [IncidentReportController::class, 'update']);
    Route::delete('/incident-reports/{incidentReport}', [IncidentReportController::class, 'destroy']);
    Route::get('/incident-reports/{incidentReport}/pictures/{slot}', [IncidentReportController::class, 'picture']);

    // Release Notes (SRS-INV-P01-F06): anyone may raise one; the creator and
    // reviewers (admin / depot manager) may edit or delete it afterwards.
    // Items catalogue behind the Release Note item picker. Everyone can search;
    // only the Material Controller (and admin) see and manage the full list.
    Route::get('/inventory-items/search', [InventoryItemController::class, 'search']);
    Route::get('/inventory-items/template', [InventoryItemController::class, 'template']);
    Route::get('/inventory-items/export', [InventoryItemController::class, 'export']);
    Route::post('/inventory-items/import', [InventoryItemController::class, 'import']);
    Route::get('/inventory-items', [InventoryItemController::class, 'index']);
    Route::post('/inventory-items', [InventoryItemController::class, 'store']);
    Route::put('/inventory-items/{inventoryItem}', [InventoryItemController::class, 'update']);
    Route::delete('/inventory-items/{inventoryItem}', [InventoryItemController::class, 'destroy']);

    Route::get('/release-notes/inventory-specialist', [ReleaseNoteController::class, 'inventorySpecialist']);
    Route::get('/release-note-receivers', [ReleaseNoteReceiverController::class, 'index']);
    Route::post('/release-note-receivers', [ReleaseNoteReceiverController::class, 'store']);
    Route::delete('/release-note-receivers/{receiver}', [ReleaseNoteReceiverController::class, 'destroy']);
    Route::get('/release-notes', [ReleaseNoteController::class, 'index']);
    Route::post('/release-notes', [ReleaseNoteController::class, 'store']);
    Route::get('/release-notes/{releaseNote}', [ReleaseNoteController::class, 'show']);
    Route::put('/release-notes/{releaseNote}', [ReleaseNoteController::class, 'update']);
    Route::post('/release-notes/{releaseNote}/action', [ReleaseNoteController::class, 'act']);
    Route::post('/release-notes/{releaseNote}/batches', [ReleaseNoteController::class, 'addBatch']);
    Route::post('/release-notes/{releaseNote}/batches/{batch}/action', [ReleaseNoteController::class, 'actOnBatch']);
    Route::post('/release-notes/{releaseNote}/close', [ReleaseNoteController::class, 'closeVisit']);
    Route::delete('/release-notes/{releaseNote}', [ReleaseNoteController::class, 'destroy']);

    Route::get('/calendar/events', [CalendarEventController::class, 'index']);
    Route::get('/calendar/users', [CalendarEventController::class, 'users']);
    Route::post('/calendar/events', [CalendarEventController::class, 'store']);
    Route::patch('/calendar/events/{calendarEvent}', [CalendarEventController::class, 'update']);
    Route::patch('/calendar/events/{calendarEvent}/done', [CalendarEventController::class, 'toggleDone']);
    Route::patch('/calendar/events/{calendarEvent}/progress', [CalendarEventController::class, 'progress']);
    Route::get('/calendar/tasks', [CalendarEventController::class, 'tasks']);
    Route::delete('/calendar/events/{calendarEvent}', [CalendarEventController::class, 'destroy']);
    Route::get('/calendar/stats', [CalendarEventController::class, 'stats']);

    // Auth & profile
    Route::post('/auth/logout', [AuthController::class, 'logout']);
    Route::get('/auth/me',      [AuthController::class, 'me']);
    Route::put('/auth/profile/contact', [AuthController::class, 'updateContactDetails']);
    Route::post('/auth/profile-photo',   [AuthController::class, 'saveProfilePhoto']);
    Route::get('/auth/profile-photo',    [AuthController::class, 'profilePhoto']);
    Route::get('/users/{user}/profile-photo', [AuthController::class, 'userProfilePhoto']);
    Route::delete('/auth/profile-photo', [AuthController::class, 'deleteProfilePhoto']);

    // Lookups — active items only (read-only for all authenticated users)
    Route::get('/lookups', [LookupController::class, 'index']);

    // Positions — read-only for all (autocomplete on forms)
    Route::get('/positions', [PositionController::class, 'index']);

    // Projects — read-only for all (project code display)
    Route::get('/projects', [ProjectController::class, 'index']);

    // E-Signature (own)
    Route::post('/user/signature', [SignatureController::class, 'saveMySignature']);
    Route::get('/user/me',         [SignatureController::class, 'me']);

    // ── Leave Requests & Overtime — every authenticated user can submit ────────
    Route::get('/leave-requests/calendar',                        [LeaveRequestController::class, 'calendar']);
    Route::get('/leave-requests',                                 [LeaveRequestController::class, 'index']);
    Route::post('/leave-requests',                                [LeaveRequestController::class, 'store']);
    Route::get('/leave-requests/{leaveRequest}',                  [LeaveRequestController::class, 'show']);
    Route::get('/leave-requests/{leaveRequest}/medical-attachment', [LeaveRequestController::class, 'medicalAttachment']);
    Route::post('/leave-requests/{leaveRequest}/manager-approve', [LeaveRequestController::class, 'managerApprove']);
    Route::post('/leave-requests/{leaveRequest}/hr-approve',      [LeaveRequestController::class, 'hrApprove']);
    Route::post('/leave-requests/{leaveRequest}/approve',         [LeaveRequestController::class, 'approve']);
    Route::patch('/leave-requests/{leaveRequest}/details',        [LeaveRequestController::class, 'updateDetails']);
    Route::post('/leave-requests/{leaveRequest}/reject',          [LeaveRequestController::class, 'reject']);
    Route::post('/leave-requests/{leaveRequest}/cancel',          [LeaveRequestController::class, 'cancel']);
    Route::post('/leave-requests/{leaveRequest}/approve-cancellation', [LeaveRequestController::class, 'approveCancellation']);
    Route::post('/leave-requests/{leaveRequest}/cancel-approved',      [LeaveRequestController::class, 'cancelApproved']);
    Route::post('/leave-requests/{leaveRequest}/reject-cancellation',  [LeaveRequestController::class, 'rejectCancellation']);
    Route::post('/leave-requests/{leaveRequest}/request-amendment',    [LeaveRequestController::class, 'requestAmendment']);
    Route::post('/leave-requests/{leaveRequest}/approve-amendment',    [LeaveRequestController::class, 'approveAmendment']);
    Route::post('/leave-requests/{leaveRequest}/reject-amendment',     [LeaveRequestController::class, 'rejectAmendment']);
    Route::post('/leave-requests/{leaveRequest}/reschedule',      [LeaveRequestController::class, 'reschedule']);
    Route::post('/leave-requests/{leaveRequest}/archive',         [LeaveRequestController::class, 'archive']);
    Route::delete('/leave-requests/{leaveRequest}/archive',       [LeaveRequestController::class, 'unarchive']);
    Route::put('/leave-requests/{leaveRequest}/tracking-no',      [LeaveRequestController::class, 'updateTrackingNo']);

    // ── Notifications — every authenticated user ──────────────────────────────
    Route::get('/notifications', [NotificationController::class, 'index']);
    Route::post('/notifications/read-all', [NotificationController::class, 'markAllRead']);
    Route::patch('/notifications/{notification}/read', [NotificationController::class, 'markRead']);
    Route::post('/notifications/{notification}/read', [NotificationController::class, 'markRead']); // legacy client
    Route::patch('/notifications/{notification}/action', [NotificationController::class, 'action']);
    Route::delete('/notifications/{notification}', [NotificationController::class, 'destroy']);
    Route::get('/notifications/preferences', [NotificationController::class, 'preferences']);
    Route::put('/notifications/preferences', [NotificationController::class, 'updatePreferences']);

    // Resignation tickets: HR creates; Depot Manager/Admin performs the decision.
    Route::get('/resignation-requests', [ResignationRequestController::class, 'index']);
    Route::post('/resignation-requests', [ResignationRequestController::class, 'store']);
    Route::post('/resignation-requests/{resignationRequest}/approve', [ResignationRequestController::class, 'approve']);
    Route::post('/resignation-requests/{resignationRequest}/reject', [ResignationRequestController::class, 'reject']);

    // ── Web push subscriptions — every authenticated user ─────────────────────
    Route::get('/push/public-key',   [PushController::class, 'publicKey']);
    Route::post('/push/subscribe',   [PushController::class, 'subscribe']);
    Route::post('/push/unsubscribe', [PushController::class, 'unsubscribe']);

    // ── Subordinates — any manager can fetch their own ────────────────────────
    Route::get('/users/subordinates', [UserController::class, 'subordinates']);

    // ── Depot Manager & HR — any authenticated user (auto-fill on forms) ──────
    Route::get('/users/depot-manager', [UserController::class, 'depotManager']);
    Route::get('/users/hr-officer',    [UserController::class, 'hrOfficer']);

    // CCP daily attendance: limited to Intervention/Mainline employees.
    Route::get('/ccp/attendance',        [AttendanceController::class, 'ccpDaily']);
    Route::get('/ccp/leave-balances',    [LeaveBalanceController::class, 'ccpTeam']);
    Route::post('/ccp/attendance/manual',[AttendanceController::class, 'ccpManual']);
    Route::post('/ccp/attendance/manual/bulk', [AttendanceController::class, 'ccpBulkManual']);
    Route::get('/intervention-shifts', [InterventionShiftPlanController::class, 'index']);
    Route::post('/intervention-shifts/bulk', [InterventionShiftPlanController::class, 'bulkUpdate']);

    // Everyone's leave and overtime forms read these; index() limits what non-HR users get.
    Route::get('/settings', [SettingsController::class, 'index']);

    Route::get('/maintenance-tasks/options', [MaintenanceTaskController::class, 'options']);
    Route::get('/maintenance-tasks', [MaintenanceTaskController::class, 'index']);
    Route::post('/maintenance-tasks', [MaintenanceTaskController::class, 'store']);
    Route::put('/maintenance-tasks/{maintenanceTask}', [MaintenanceTaskController::class, 'update']);
    Route::delete('/maintenance-tasks/{maintenanceTask}', [MaintenanceTaskController::class, 'destroy']);
    Route::get('/maintenance-tasks/{maintenanceTask}/activities', [MaintenanceTaskController::class, 'activities']);
    Route::post('/maintenance-tasks/{maintenanceTask}/activities', [MaintenanceTaskController::class, 'addActivity']);

    // PM monthly train schedule. Authorization is enforced by the controller.
    Route::get('/schedule', [MaintenanceScheduleController::class, 'index']);
    Route::get('/schedule/history', [MaintenanceScheduleController::class, 'history']);
    Route::post('/schedule/generate', [MaintenanceScheduleController::class, 'generate']);
    Route::post('/schedule/entry', [MaintenanceScheduleController::class, 'storeEntry']);
    Route::delete('/schedule/entry', [MaintenanceScheduleController::class, 'destroyEntry']);
    Route::post('/schedule/batch', [MaintenanceScheduleController::class, 'saveBatch']);
    Route::put('/schedule/meta/{date}', [MaintenanceScheduleController::class, 'updateMeta']);
    Route::post('/schedule/upload', [MaintenanceScheduleController::class, 'upload']);

    // ── Procurement (PRF) — every authenticated user can submit; approvals
    //     gated inside the controller (procurement → ehs → depot_manager)
    Route::prefix('procurement')->group(function () {
        Route::get('/prfs',                  [PrfController::class, 'index']);
        Route::post('/prfs',                 [PrfController::class, 'store']);
        Route::post('/prfs/merge',           [PrfController::class, 'merge']);
        Route::get('/prfs/{prf}',            [PrfController::class, 'show']);
        Route::put('/prfs/{prf}',            [PrfController::class, 'update']);
        Route::patch('/prfs/{prf}/ehs-requirements', [PrfController::class, 'updateEhsRequirements']);
        Route::delete('/prfs/{prf}',         [PrfController::class, 'destroy']);
        Route::post('/prfs/{prf}/cancel',    [PrfController::class, 'cancel']);
        Route::post('/prfs/{prf}/complete',  [PrfController::class, 'complete']);
        Route::post('/prfs/{prf}/close',     [PrfController::class, 'close']);
        Route::post('/prfs/{prf}/igi-confirmation', [PrfController::class, 'setIgiConfirmation']);
        Route::post('/prfs/{prf}/reopen',    [PrfController::class, 'reopen']);
        Route::post('/prfs/{prf}/approve',     [PrfController::class, 'approve']);
        Route::post('/prfs/{prf}/reject',      [PrfController::class, 'reject']);
        Route::post('/prfs/{prf}/reschedule',  [PrfController::class, 'reschedule']);
        Route::put('/prfs/{prf}/tracking-no',  [PrfController::class, 'updateTrackingNo']);

        // Purchase Orders — Admin, Depot Manager, Purchasing only (gated in controller)
        Route::get('/pos',          [PurchaseOrderController::class, 'index']);
        Route::post('/pos',         [PurchaseOrderController::class, 'store']);
        Route::get('/pos/{po}',     [PurchaseOrderController::class, 'show']);
        Route::post('/pos/{po}/deliveries', [PurchaseOrderController::class, 'recordDelivery']);
        Route::post('/pos/{po}/deliveries/{batchId}/decision', [PurchaseOrderController::class, 'decideDelivery']);
        Route::put('/pos/{po}',     [PurchaseOrderController::class, 'update']);
        Route::post('/pos/{po}/submit-approval', [PurchaseOrderController::class, 'submitForApproval']);
        Route::post('/pos/{po}/decision', [PurchaseOrderController::class, 'decide']);

        // Incoming Goods Inspection — Admin, Depot Manager, Purchasing only (gated in controller)
        Route::get('/igis',         [IgiController::class, 'index']);
        Route::post('/igis',        [IgiController::class, 'store']);
        Route::get('/igis/{igi}',   [IgiController::class, 'show']);
        Route::put('/igis/{igi}',   [IgiController::class, 'update']);
        Route::post('/igis/{igi}/submit-approval', [IgiController::class, 'submitForApproval']);
        Route::post('/igis/{igi}/decision', [IgiController::class, 'decide']);

        // SOP records — supplier assessment/evaluation, quotations, budgets,
        // rejected goods and the live PO/PR control sheet.
        Route::get('/suppliers', [ProcurementRegistryController::class, 'suppliers']);
        Route::post('/suppliers', [ProcurementRegistryController::class, 'storeSupplier']);
        Route::post('/suppliers/import', [ProcurementRegistryController::class, 'importSuppliers']);
        Route::put('/suppliers/{supplier}', [ProcurementRegistryController::class, 'updateSupplier']);
        Route::get('/suppliers/{supplier}/evaluation-suggestion', [ProcurementRegistryController::class, 'evaluationSuggestion']);
        Route::post('/suppliers/{supplier}/evaluations', [ProcurementRegistryController::class, 'evaluateSupplier']);
        Route::get('/prfs/{prf}/quotations', [ProcurementRegistryController::class, 'quotations']);
        Route::post('/prfs/{prf}/quotations', [ProcurementRegistryController::class, 'storeQuotation']);
        Route::delete('/prfs/{prf}/quotations/{quotation}', [ProcurementRegistryController::class, 'destroyQuotation']);
        Route::get('/master-control', [ProcurementMasterController::class, 'index']);
        Route::post('/master-control/import', [ProcurementMasterController::class, 'import']);
        Route::patch('/master-control/prfs/{prf}/department', [ProcurementMasterController::class, 'updateDepartment']);
        Route::patch('/master-control/items/{item}/quotation-received', [ProcurementMasterController::class, 'updateQuotationReceived']);
        Route::get('/budgets', [ProcurementRegistryController::class, 'budgets']);
        Route::post('/budgets', [ProcurementRegistryController::class, 'storeBudget']);
        Route::post('/budgets/{budget}/decision', [ProcurementRegistryController::class, 'approveBudget']);
        Route::get('/rejected-goods', [ProcurementRegistryController::class, 'rejectedGoods']);
        Route::post('/rejected-goods', [ProcurementRegistryController::class, 'storeRejectedGood']);
        Route::put('/rejected-goods/{rejectedGood}', [ProcurementRegistryController::class, 'updateRejectedGood']);
        Route::get('/control-log', [ProcurementRegistryController::class, 'controlLog']);
    });

    // ── Employee search — all authenticated users (for leave request autocomplete)
    Route::get('/employees/upcoming-birthdays', [EmployeeController::class, 'upcomingBirthdays']);
    Route::get('/employees/autocomplete', [EmployeeController::class, 'autocomplete']);
    Route::get('/employees/{employee}/form-profile', [EmployeeController::class, 'formProfile']);
    Route::get('/employees/{employee}/leave-balance', [LeaveBalanceController::class, 'show']);
    Route::get('/my/leave-balance', [LeaveBalanceController::class, 'mine']);

    // ── HR Only — Admin, Depot Manager, HR department ─────────────────────────
    Route::middleware('hr.only')->group(function () {

        // Workforce & Employees
        Route::get('/employees',                                  [EmployeeController::class, 'index']);
        Route::post('/employees',                                 [EmployeeController::class, 'store']);
        Route::get('/employees/stats',                            [EmployeeController::class, 'stats']);
        Route::post('/employees/import',                          [EmployeeController::class, 'import']);
        Route::get('/employees/export',                           [EmployeeController::class, 'export']);
        Route::get('/employees/org-chart',                        [EmployeeController::class, 'orgChart']);
        Route::post('/employees/bulk-saturday-group',             [EmployeeController::class, 'bulkSaturdayGroup']);
        Route::post('/employees/bulk-direct-manager',              [EmployeeController::class, 'bulkDirectManager']);
        Route::put('/employees/{employee}/manager',               [EmployeeController::class, 'updateManager']);
        Route::get('/employees/{employee}',                       [EmployeeController::class, 'show']);
        Route::put('/employees/{employee}',                       [EmployeeController::class, 'update']);
        Route::delete('/employees/{employee}',                    [EmployeeController::class, 'destroy']);
        Route::put('/employees/{employee}/leave-balance',         [LeaveBalanceController::class, 'update']);
        Route::post('/employees/{employee}/signature',            [SignatureController::class, 'saveEmployeeSignature']);

        // Attendance
        Route::prefix('attendance')->group(function () {
            Route::get('/',                          [AttendanceController::class, 'index']);
            Route::get('/dashboard-week',            [AttendanceController::class, 'dashboardWeek']);
            Route::post('/upload',                   [AttendanceController::class, 'upload']);
            Route::post('/upload-excel',             [AttendanceController::class, 'uploadExcel']);
            Route::post('/manual',                   [AttendanceController::class, 'manual']);
            Route::post('/manual/bulk',              [AttendanceController::class, 'bulkManual']);
            Route::get('/absence-deductions/{employee}', [AttendanceController::class, 'absenceDeductions']);
            Route::get('/late-deductions/{employee}',    [AttendanceController::class, 'lateDeductions']);
            Route::get('/summary/{employee_id}',     [AttendanceController::class, 'summary']);
            Route::delete('/{id}',                   [AttendanceController::class, 'destroy']);
            Route::get('/export',                    [AttendanceController::class, 'exportExcel']);
            Route::get('/export-all',                [AttendanceController::class, 'exportAllExcel']);
            Route::get('/internal-salary',           [AttendanceController::class, 'internalSalary']);
            Route::get('/internal-salary/export',    [AttendanceController::class, 'internalSalaryExport']);
            Route::get('/logs',                      [AttendanceController::class, 'logs']);
        });

        // Employee Assets & Clearance
        Route::get('/assets/stats',                              [EmployeeAssetController::class, 'stats']);
        Route::get('/assets/clearance/{employee_id}',            [EmployeeAssetController::class, 'clearance']);
        Route::get('/assets/clearance/{employee_id}/report',     [ClearanceReportController::class, 'generate']);
        Route::get('/assets',                                    [EmployeeAssetController::class, 'index']);
        Route::post('/assets',                                   [EmployeeAssetController::class, 'store']);
        Route::get('/assets/{asset}',                            [EmployeeAssetController::class, 'show']);
        Route::put('/assets/{asset}',                            [EmployeeAssetController::class, 'update']);
        Route::delete('/assets/{asset}',                         [EmployeeAssetController::class, 'destroy']);
        Route::post('/assets/{asset}/return',                    [EmployeeAssetController::class, 'markReturned']);

        // IT Asset Register
        Route::get('/it-assets/stats',               [ITAssetController::class, 'stats']);
        Route::get('/it-assets/export',              [ITAssetController::class, 'export']);
        Route::get('/it-assets/template',            [ITAssetController::class, 'template']);
        Route::post('/it-assets/import',             [ITAssetController::class, 'import']);
        Route::get('/it-assets',                     [ITAssetController::class, 'index']);
        Route::post('/it-assets',                    [ITAssetController::class, 'store']);
        Route::put('/it-assets/{itAsset}',           [ITAssetController::class, 'update']);
        Route::delete('/it-assets/{itAsset}',        [ITAssetController::class, 'destroy']);
        Route::post('/it-assets/{itAsset}/assign',   [ITAssetController::class, 'assign']);

        // Issuing Sources — used by the clearance form to route asset returns
        Route::get('/issuing-sources',                    [IssuingSourceController::class, 'index']);
        Route::post('/issuing-sources',                   [IssuingSourceController::class, 'store']);
        Route::put('/issuing-sources/{issuingSource}',    [IssuingSourceController::class, 'update']);
        Route::delete('/issuing-sources/{issuingSource}', [IssuingSourceController::class, 'destroy']);

        // Disciplinary cases
        Route::get('/disciplinary-cases/stats',           [DisciplinaryCaseController::class, 'stats']);
        Route::get('/disciplinary-cases',                 [DisciplinaryCaseController::class, 'index']);
        Route::post('/disciplinary-cases',                [DisciplinaryCaseController::class, 'store']);
        Route::get('/disciplinary-cases/{disciplinaryCase}', [DisciplinaryCaseController::class, 'show']);
        Route::put('/disciplinary-cases/{disciplinaryCase}', [DisciplinaryCaseController::class, 'update']);
        Route::delete('/disciplinary-cases/{disciplinaryCase}', [DisciplinaryCaseController::class, 'destroy']);

        // Settings
        Route::post('/settings',                           [SettingsController::class, 'update']);
        Route::get('/settings/managers',                   [SettingsController::class, 'managers']);
        Route::get('/settings/manager/{userId}/employees', [SettingsController::class, 'managerEmployees']);
        Route::post('/settings/assign',                    [SettingsController::class, 'assignEmployee']);

        // Public Holidays
        Route::get('/public-holidays',       [PublicHolidayController::class, 'index']);
        Route::post('/public-holidays',      [PublicHolidayController::class, 'store']);
        Route::put('/public-holidays/{id}',  [PublicHolidayController::class, 'update']);
        Route::delete('/public-holidays/{id}', [PublicHolidayController::class, 'destroy']);

    }); // end hr.only

    // ── Admin Only ────────────────────────────────────────────────────────────
    Route::middleware('admin.only')->group(function () {
        Route::get('/users',                           [UserController::class, 'index']);
        Route::post('/users',                          [UserController::class, 'store']);
        Route::put('/users/{user}',                    [UserController::class, 'update']);
        Route::delete('/users/{user}',                 [UserController::class, 'destroy']);
        Route::post('/users/{user}/reset-password',    [UserController::class, 'resetPassword']);
        Route::get('/users/{user}/signature',          [UserController::class, 'signature']);
        Route::post('/users/{user}/signature',         [UserController::class, 'saveSignature']);
        Route::get('/users/managers',                  [UserController::class, 'managers']);
        Route::get('/users/{user}/assigned-employees', [UserController::class, 'assignedEmployees']);
        Route::post('/users/{user}/assign-employee',   [UserController::class, 'assignEmployee']);
        Route::post('/users/{user}/link-employee',     [UserController::class, 'linkEmployee']);

        // Lookups — admin management
        Route::get('/lookups/all',           [LookupController::class, 'all']);
        Route::post('/lookups',              [LookupController::class, 'store']);
        Route::put('/lookups/{lookup}',      [LookupController::class, 'update']);
        Route::delete('/lookups/{lookup}',   [LookupController::class, 'destroy']);

        // Positions — admin management
        Route::get('/positions/all',              [PositionController::class, 'all']);
        Route::post('/positions',                 [PositionController::class, 'store']);
        Route::put('/positions/{position}',       [PositionController::class, 'update']);
        Route::delete('/positions/{position}',    [PositionController::class, 'destroy']);
        Route::post('/positions/merge',           [PositionController::class, 'merge']);

        // Permissions matrix
        Route::get('/permissions/matrix',         [PermissionController::class, 'matrix']);
        Route::post('/permissions/toggle',        [PermissionController::class, 'toggle']);

        // Team Transfer (bulk reorg)
        Route::post('/team-transfer',             [TeamTransferController::class, 'transfer']);

        // Projects — admin management (create/edit/delete)
        Route::post('/projects',              [ProjectController::class, 'store']);
        Route::put('/projects/{project}',     [ProjectController::class, 'update']);
        Route::delete('/projects/{project}',  [ProjectController::class, 'destroy']);

        // Assignment Rules (auto direct-manager by position/department)
        Route::get('/assignment-rules',              [AssignmentRuleController::class, 'index']);
        Route::post('/assignment-rules',             [AssignmentRuleController::class, 'store']);
        Route::put('/assignment-rules/{assignmentRule}',    [AssignmentRuleController::class, 'update']);
        Route::delete('/assignment-rules/{assignmentRule}', [AssignmentRuleController::class, 'destroy']);
        Route::post('/assignment-rules/apply',       [AssignmentRuleController::class, 'apply']);

        // ── Maintenance — Equipment & Job Cards ──────────────────────────
        Route::get('/equipment/stats',       [\App\Http\Controllers\EquipmentController::class, 'stats']);
        Route::apiResource('equipment',      \App\Http\Controllers\EquipmentController::class);

        Route::get('/job-cards/stats',       [\App\Http\Controllers\JobCardController::class, 'stats']);
        Route::apiResource('job-cards',      \App\Http\Controllers\JobCardController::class);

        // Fleet Checks
        Route::get('/fleet-checks/stats',    [FleetCheckController::class, 'stats']);
        Route::apiResource('fleet-checks',   FleetCheckController::class);

        // Withdrawals
        Route::get('/withdrawals/stats',     [WithdrawalController::class, 'stats']);
        Route::apiResource('withdrawals',    WithdrawalController::class);
    });
});

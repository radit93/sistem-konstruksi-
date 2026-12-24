<?php

use App\Http\Controllers\Admin\DepartmentController;
use App\Http\Controllers\Admin\PermissionController;
use App\Http\Controllers\Admin\RoleController;
use App\Http\Controllers\Admin\UserController;
use App\Http\Controllers\AuthController;
use App\Http\Controllers\BomGenerationController;
use App\Http\Controllers\BoqGenerationController;
use App\Http\Controllers\CrudController;
use App\Http\Controllers\MaterialDocumentController;
use App\Http\Controllers\MaterialInventoryController;
use App\Http\Controllers\MaterialMasterController;
use App\Http\Controllers\MaterialReportController;
use App\Http\Controllers\QcNdtController;
use Illuminate\Support\Facades\Route;

Route::post('/login', [AuthController::class, 'login'])
    ->middleware('throttle:login')
    ->name('login');

// Link PDF isometrik di laporan Excel: dibuka tanpa login, dijaga tanda tangan berbatas waktu.
Route::get('/drawings/{id}/file/signed', [CrudController::class, 'signedDrawingFile'])
    ->whereNumber('id')
    ->middleware(['signed:relative', 'throttle:api'])
    ->name('drawings.file.signed');

Route::middleware(['auth:sanctum', 'throttle:api'])->group(function () {
    Route::get('/me', [AuthController::class, 'me']);
    Route::post('/logout', [AuthController::class, 'logout']);

    // Administration (SUPERADMIN). Every route carries the permission it needs;
    // superadmin passes all of them through Gate::before.
    Route::prefix('admin')->group(function () {
        Route::get('/departments', [DepartmentController::class, 'index'])->middleware('permission:department.view');
        Route::post('/departments', [DepartmentController::class, 'store'])->middleware('permission:department.create');
        Route::put('/departments/{department}', [DepartmentController::class, 'update'])->middleware('permission:department.update');
        Route::delete('/departments/{department}', [DepartmentController::class, 'destroy'])->middleware('permission:department.delete');

        Route::get('/roles', [RoleController::class, 'index'])->middleware('permission:role.view');
        Route::post('/roles', [RoleController::class, 'store'])->middleware('permission:role.create');
        Route::put('/roles/{role}', [RoleController::class, 'update'])->middleware('permission:role.update');
        Route::delete('/roles/{role}', [RoleController::class, 'destroy'])->middleware('permission:role.delete');

        Route::get('/users', [UserController::class, 'index'])->middleware('permission:user.view');
        Route::post('/users', [UserController::class, 'store'])->middleware('permission:user.create');
        Route::put('/users/{user}', [UserController::class, 'update'])->middleware('permission:user.update');
        Route::delete('/users/{user}', [UserController::class, 'destroy'])->middleware('permission:user.delete');
        Route::post('/users/{user}/password', [UserController::class, 'resetPassword'])->middleware('permission:user.reset-password');
        Route::put('/users/{user}/role', [UserController::class, 'assignRole'])->middleware('permission:role.assign');

        Route::get('/permissions', [PermissionController::class, 'index'])->middleware('permission:access.view');
        Route::get('/roles/{role}/permissions', [PermissionController::class, 'forRole'])->middleware('permission:access.view');
        Route::put('/roles/{role}/permissions', [PermissionController::class, 'sync'])->middleware('permission:access.update');
    });

    $resRegex = 'projects|drawings|joints|stock|inspections|test-packages|hse-permits|hse-hazards|hse-tbm|hse-manhours|hse|scopes|progress|daily-progress|line-services|material-standards|fitting-standards|fitting-catalogs|pipe-standards|system-parameters|piping-class-templates|pipe-schedules|welding-maps|bill-of-materials|engineering-boqs|document-controls|project-milestones|project-members|budget-items|material-receivings|material-inspections|material-storings|material-issuings';
    Route::get('/bootstrap', [CrudController::class, 'bootstrap']);
    Route::get('/overview', [CrudController::class, 'overview']);
    Route::get('/hse-summary', [CrudController::class, 'hseSummary']);
    Route::get('/hse-pic-options', [CrudController::class, 'hsePicOptions']);
    Route::get('/hse-options', [CrudController::class, 'hseOptions']);
    Route::post('/hse-permits/{id}/approve', [CrudController::class, 'approveHsePermit']);
    Route::post('/hse-permits/{id}/reject', [CrudController::class, 'rejectHsePermit']);
    Route::get('/material-requirements', [CrudController::class, 'materialRequirements']);

    // D-8 (b): rencana dan sampel NDT per line/welder (QA/QC).
    Route::prefix('qc')->group(function () {
        Route::get('/ndt-plan', [QcNdtController::class, 'plan']);
        Route::put('/ndt-extents', [QcNdtController::class, 'updateExtent']);
        Route::post('/ndt-samples', [QcNdtController::class, 'selectSamples']);
        Route::put('/ndt-selection/{id}', [QcNdtController::class, 'updateSelection'])->whereNumber('id');
    });

    Route::prefix('material-reports')->group(function () {
        Route::get('/receiving', [MaterialReportController::class, 'receiving']);
        Route::get('/issuing', [MaterialReportController::class, 'issuing']);
        Route::get('/stock', [MaterialReportController::class, 'stockList']);
        Route::get('/location-map', [MaterialReportController::class, 'locationMap']);
    });

    Route::get('/material-documents', [MaterialDocumentController::class, 'index']);
    Route::post('/material-documents', [MaterialDocumentController::class, 'store']);
    Route::get('/material-documents/{materialDocument}/download', [MaterialDocumentController::class, 'download']);
    Route::delete('/material-documents/{materialDocument}', [MaterialDocumentController::class, 'destroy']);

    // Priority C: Auto-generate BOM/MTO dari isometrik drawing & piping class.
    Route::get('/drawings/{id}/file', [CrudController::class, 'downloadDrawingFile'])->whereNumber('id');
    Route::get('/drawings/{id}/detail', [CrudController::class, 'drawingDetail'])->whereNumber('id');
    Route::get('/drawings/{id}/joint-sheet', [CrudController::class, 'drawingJointSheet'])->whereNumber('id');
    Route::get('/drawings/{id}/excel', [CrudController::class, 'exportDrawingExcel'])->whereNumber('id');
    Route::put('/drawings/{id}/joint-sheet', [CrudController::class, 'saveDrawingJointSheet'])->whereNumber('id');
    Route::get('/drawings/{id}/qc-sheet', [CrudController::class, 'drawingQcSheet'])->whereNumber('id');
    Route::put('/drawings/{id}/qc-sheet', [CrudController::class, 'saveDrawingQcSheet'])->whereNumber('id');
    // D-9 (b): QA/QC menyetujui atau menolak fit-up joint.
    Route::post('/joints/{id}/fitup-approval', [CrudController::class, 'approveJointFitup'])->whereNumber('id');
    Route::get('/projects/{id}/iso-report', [CrudController::class, 'projectIsoReport'])->whereNumber('id');
    Route::get('/projects/{id}/welding-map/excel', [CrudController::class, 'exportWeldingMap'])->whereNumber('id');
    Route::match(['get', 'put'], '/projects/{id}/engineering-rates', [CrudController::class, 'engineeringRates'])->whereNumber('id');
    Route::get('/projects/{id}/iso-report/excel', [CrudController::class, 'exportProjectIsoReport'])->whereNumber('id');
    Route::get('/hse-files/{res}/{id}/{field}', [CrudController::class, 'downloadHseFile'])->whereNumber('id');
    Route::post('/drawings/{drawing}/generate-bom', [BomGenerationController::class, 'store']);
    Route::post('/engineering-boqs/sync-from-welding-map', [BoqGenerationController::class, 'sync']);

    Route::post('/material-receivings/{id}/request-inspection', [CrudController::class, 'requestMaterialInspection']);
    Route::post('/material-storings/{id}/transfer', [CrudController::class, 'transferMaterialStock']);
    Route::patch('/milestone-activities/{id}/toggle', [CrudController::class, 'toggleMilestoneActivity']);
    Route::patch('/milestone-activities/{id}/note', [CrudController::class, 'noteMilestoneActivity']);
    Route::post('/material-returns', [MaterialInventoryController::class, 'storeReturn']);
    Route::post('/material-adjustments', [MaterialInventoryController::class, 'storeAdjustment']);
    Route::get('/material-returns', [MaterialInventoryController::class, 'indexReturns']);
    Route::get('/material-adjustments', [MaterialInventoryController::class, 'indexAdjustments']);
    Route::get('/material-stock-movements', [MaterialInventoryController::class, 'indexMovements']);
    Route::post('/material-adjustments/{adjustment}/approve', [MaterialInventoryController::class, 'approveAdjustment']);
    Route::post('/material-adjustments/{adjustment}/reject', [MaterialInventoryController::class, 'rejectAdjustment']);
    Route::post('/material-adjustments/{adjustment}/cancel', [MaterialInventoryController::class, 'cancelAdjustment']);
    Route::get('/material-masters/{type}', [MaterialMasterController::class, 'index']);
    Route::post('/material-masters/vendors', [MaterialMasterController::class, 'storeVendor']);
    Route::get('/fitting-standards/lookup', [CrudController::class, 'lookupFitting']);
    Route::get('/{res}', [CrudController::class, 'index'])->where('res', $resRegex);
    Route::get('/{res}/{id}', [CrudController::class, 'show'])->where('res', $resRegex);
    Route::post('/{res}', [CrudController::class, 'store'])->where('res', $resRegex);
    Route::put('/{res}/{id}', [CrudController::class, 'update'])->where('res', $resRegex);
    Route::delete('/{res}/{id}', [CrudController::class, 'destroy'])->where('res', $resRegex);
});

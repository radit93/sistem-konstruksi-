<?php

namespace App\Services;

use App\Models\BillOfMaterial;
use App\Models\Drawing;
use App\Models\MaterialAdjustment;
use App\Models\MaterialInspection;
use App\Models\MaterialIssuing;
use App\Models\MaterialReceiving;
use App\Models\MaterialReturn;
use App\Models\MaterialStockMovement;
use App\Models\MaterialStoring;
use App\Models\Project;
use App\Models\SystemParameter;
use App\Models\User;
use App\Support\MaterialText;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class MaterialFlowService
{
    public function createReturn(MaterialIssuing $issuing, array $data, User $user): MaterialReturn
    {
        return DB::transaction(function () use ($issuing, $data, $user): MaterialReturn {
            $issuing = MaterialIssuing::query()->lockForUpdate()->findOrFail($issuing->id);
            if ($issuing->status !== 'ISSUED') {
                throw ValidationException::withMessages([
                    'material_issuing_id' => 'Return hanya boleh untuk issuing berstatus ISSUED.',
                ]);
            }
            $stock = MaterialStoring::query()->lockForUpdate()->findOrFail($issuing->material_storing_id);
            $qty = (float) $data['qty'];
            $alreadyReturned = (float) MaterialReturn::query()->where('material_issuing_id', $issuing->id)->sum('qty');
            if ($alreadyReturned + $qty > (float) $issuing->qty + 0.0001) {
                throw ValidationException::withMessages(['qty' => 'Qty return melebihi qty issuing.']);
            }
            $return = MaterialReturn::create([
                'project_id' => $stock->project_id,
                'material_issuing_id' => $issuing->id,
                'material_storing_id' => $stock->id,
                // Suffix acak mencegah tabrakan nomor saat dua return dibuat
                // pada detik yang sama.
                'return_no' => 'RT-'.now()->format('YmdHis').'-'.$issuing->id.'-'.Str::upper(Str::random(4)),
                'qty' => $qty, 'unit' => $stock->unit,
                'condition' => $data['condition'], 'reason' => $data['reason'] ?? null,
                'status' => 'APPLIED', 'department_id' => $stock->department_id, 'created_by' => $user->id,
            ]);
            if ($data['condition'] === 'GOOD') {
                $stock->increment('stock_in', $qty);
                $stock->increment('balance', $qty);
                $stock->update(['status' => 'AVAILABLE', 'last_movement_at' => now()]);
                $this->recordMovement($stock, 'IN', $qty, $stock->unit, (float) $stock->balance, 'return', $return->id, $user, 'Material return');
            } else {
                // Material rusak/scrap tetap tercatat di ledger sebagai jejak
                // audit, tetapi tidak menambah saldo stok yang bisa dipakai.
                $this->recordMovement(
                    $stock,
                    'RETURN_'.$data['condition'],
                    $qty,
                    $stock->unit,
                    (float) $stock->balance,
                    'return',
                    $return->id,
                    $user,
                    'Return kondisi '.$data['condition'].' tidak masuk stok'
                );
            }

            return $return->fresh();
        });
    }

    public function requestAdjustment(MaterialStoring $stock, array $data, User $user): MaterialAdjustment
    {
        $this->assertLotNotVoid($stock);

        return MaterialAdjustment::create([
            'project_id' => $stock->project_id, 'material_storing_id' => $stock->id,
            'adjustment_no' => 'ADJ-'.now()->format('YmdHis').'-'.$stock->id.'-'.Str::upper(Str::random(4)),
            'qty_delta' => $data['qty_delta'], 'balance_before' => $stock->balance,
            'reason' => $data['reason'], 'notes' => $data['notes'] ?? null,
            'status' => 'PENDING', 'requested_by' => $user->id,
        ]);
    }

    public function approveAdjustment(MaterialAdjustment $adjustment, User $user): MaterialAdjustment
    {
        return DB::transaction(function () use ($adjustment, $user): MaterialAdjustment {
            $locked = MaterialAdjustment::query()->lockForUpdate()->findOrFail($adjustment->id);
            if ($locked->status !== 'PENDING') {
                throw ValidationException::withMessages(['status' => 'Adjustment ini sudah diproses.']);
            }
            if (! $user->isSuperAdmin() && (int) $locked->requested_by === (int) $user->id) {
                throw ValidationException::withMessages([
                    'approved_by' => 'Pengaju adjustment tidak boleh menyetujui pengajuannya sendiri.',
                ]);
            }
            $stock = MaterialStoring::query()->lockForUpdate()->findOrFail($locked->material_storing_id);
            $this->assertLotNotVoid($stock);
            $delta = (float) $locked->qty_delta;
            $balance = (float) $stock->balance + $delta;
            if ($balance < -0.0001) {
                throw ValidationException::withMessages(['qty_delta' => 'Adjustment membuat saldo stok negatif.']);
            }
            // Adjustment ikut menggeser stock_in/out agar cancel issuing tidak
            // menghapus koreksi yang sudah disetujui.
            $stock->update([
                'stock_in' => (float) $stock->stock_in + max(0, $delta),
                'stock_out' => (float) $stock->stock_out + max(0, -$delta),
                'balance' => $balance,
                'status' => $balance > 0 ? 'AVAILABLE' : 'DEPLETED',
                'last_movement_at' => now(),
            ]);
            $locked->update(['status' => 'APPROVED', 'balance_after' => $balance, 'approved_by' => $user->id, 'approved_at' => now()]);
            $this->recordMovement($stock, 'ADJUSTMENT', $delta, $stock->unit, $balance, 'adjustment', $locked->id, $user, $locked->reason);

            return $locked->fresh();
        });
    }

    /**
     * Lot VOID adalah material yang ditolak QC; koreksi qty akan membuatnya
     * bisa dikeluarkan lagi.
     */
    private function assertLotNotVoid(MaterialStoring $stock): void
    {
        if ($stock->status === 'VOID') {
            throw ValidationException::withMessages([
                'material_storing_id' => 'Lot ini sudah dibatalkan QC; qty-nya tidak bisa dikoreksi.',
            ]);
        }
    }

    public function rejectAdjustment(MaterialAdjustment $adjustment, User $user): MaterialAdjustment
    {
        return DB::transaction(function () use ($adjustment, $user): MaterialAdjustment {
            $locked = MaterialAdjustment::query()->lockForUpdate()->findOrFail($adjustment->id);
            if ($locked->status !== 'PENDING') {
                throw ValidationException::withMessages(['status' => 'Adjustment ini sudah diproses.']);
            }
            if (! $user->isSuperAdmin() && (int) $locked->requested_by === (int) $user->id) {
                throw ValidationException::withMessages([
                    'approved_by' => 'Pengaju tidak bisa menolak pengajuannya sendiri. Gunakan Batalkan.',
                ]);
            }
            $locked->update(['status' => 'REJECTED', 'approved_by' => $user->id, 'approved_at' => now()]);

            return $locked->fresh();
        });
    }

    /**
     * Pengaju menarik pengajuannya selama masih PENDING. Stok tidak berubah
     * dan approved_by tetap kosong, karena ini bukan keputusan approver.
     */
    public function cancelAdjustment(MaterialAdjustment $adjustment, User $user): MaterialAdjustment
    {
        return DB::transaction(function () use ($adjustment, $user): MaterialAdjustment {
            $locked = MaterialAdjustment::query()->lockForUpdate()->findOrFail($adjustment->id);
            if ($locked->status !== 'PENDING') {
                throw ValidationException::withMessages(['status' => 'Adjustment ini sudah diproses.']);
            }
            if ((int) $locked->requested_by !== (int) $user->id) {
                throw ValidationException::withMessages([
                    'requested_by' => 'Hanya pengaju yang bisa membatalkan adjustment ini.',
                ]);
            }
            $locked->update(['status' => 'CANCELLED', 'cancelled_at' => now()]);

            return $locked->fresh();
        });
    }

    public function requestInspection(MaterialReceiving $receiving, User $user): MaterialReceiving
    {
        return DB::transaction(function () use ($receiving): MaterialReceiving {
            $locked = MaterialReceiving::query()->lockForUpdate()->findOrFail($receiving->id);

            if ($locked->status === 'ACCEPTED') {
                throw ValidationException::withMessages([
                    'status' => 'Material sudah diterima QC; status tidak bisa diminta ulang.',
                ]);
            }

            if ($locked->storing()->where('stock_out', '>', 0)->exists()) {
                throw ValidationException::withMessages([
                    'status' => 'Stok sudah keluar; selesaikan issuing terlebih dahulu.',
                ]);
            }

            if ($locked->status !== 'REQUESTED') {
                $locked->update([
                    'status' => 'REQUESTED',
                    'inspection_requested_at' => now(),
                ]);
            }

            return $locked->fresh();
        });
    }

    public function applyInspection(MaterialInspection $inspection, User $user): void
    {
        DB::transaction(function () use ($inspection, $user): void {
            $lockedInspection = MaterialInspection::query()->lockForUpdate()->findOrFail($inspection->id);
            $receiving = $lockedInspection->material_receiving_id
                ? MaterialReceiving::query()->lockForUpdate()->find($lockedInspection->material_receiving_id)
                : null;

            if (! $receiving) {
                return;
            }

            $lockedInspection->update([
                'project_id' => $receiving->project_id,
                'department_id' => $receiving->department_id,
            ]);

            $result = strtoupper((string) $lockedInspection->result);

            if ($result === 'ACCEPTED') {
                $acceptedQty = (float) ($lockedInspection->accepted_qty ?? $receiving->qty);

                if ($acceptedQty <= 0) {
                    throw ValidationException::withMessages([
                        'accepted_qty' => 'Qty yang diterima harus lebih besar dari nol.',
                    ]);
                }

                if ($acceptedQty > (float) $receiving->qty + 0.0001) {
                    throw ValidationException::withMessages([
                        'accepted_qty' => 'Qty yang diterima tidak boleh melebihi qty penerimaan ('.(float) $receiving->qty.' '.$receiving->unit.').',
                    ]);
                }

                $previousAcceptedQty = $receiving->status === 'ACCEPTED'
                    ? (float) $receiving->accepted_qty
                    : 0.0;

                $receiving->update([
                    'status' => 'ACCEPTED',
                    'accepted_qty' => $acceptedQty,
                    'stocked_at' => now(),
                ]);

                $this->stockIn($receiving, $lockedInspection, $acceptedQty, $previousAcceptedQty, $user);

                return;
            }

            if (! in_array($result, ['HOLD', 'REJECTED'], true)) {
                throw ValidationException::withMessages([
                    'result' => 'Hasil inspeksi harus ACCEPTED, HOLD, atau REJECTED.',
                ]);
            }

            $receiving->update([
                'status' => $result,
                'accepted_qty' => null,
                'stocked_at' => null,
            ]);

            $this->voidStockIfUnused($receiving, $lockedInspection, $user);
        });
    }

    /**
     * @param  array<string, mixed>  $data
     */
    public function createIssuing(array $data, User $user): MaterialIssuing
    {
        return DB::transaction(function () use ($data, $user): MaterialIssuing {
            if (empty($data['project_id'])) {
                throw ValidationException::withMessages([
                    'project_id' => 'Project wajib dipilih untuk issuing material.',
                ]);
            }

            $data = $this->resolveIssuingLinks($data);
            $stock = $this->resolveStockForIssuing($data, $user);

            if (! $stock) {
                throw ValidationException::withMessages([
                    'material_storing_id' => 'Tidak ada lot stok yang cocok untuk departemen dan project ini. Pilih lot secara manual.',
                ]);
            }

            if ($stock) {
                $stock = MaterialStoring::query()->lockForUpdate()->findOrFail($stock->id);

                if (! $user->isSuperAdmin() && (int) $stock->department_id !== (int) $user->department_id) {
                    throw ValidationException::withMessages([
                        'material_storing_id' => 'Stok bukan milik departemen Anda.',
                    ]);
                }

                if (! empty($data['project_id']) && $stock->project_id
                    && (int) $data['project_id'] !== (int) $stock->project_id) {
                    throw ValidationException::withMessages([
                        'project_id' => 'Stok berasal dari project yang berbeda.',
                    ]);
                }

                if (! $stock->project_id || (int) $stock->project_id !== (int) $data['project_id']) {
                    throw ValidationException::withMessages([
                        'project_id' => 'Lot stok harus memiliki project yang sama dengan issuing.',
                    ]);
                }

                if (! $stock->project_id && ! empty($data['project_id'])) {
                    $stock->update(['project_id' => $data['project_id']]);
                }

                if (! empty($data['material_standard_id']) && $stock->material_standard_id
                    && (int) $data['material_standard_id'] !== (int) $stock->material_standard_id) {
                    throw ValidationException::withMessages([
                        'material_standard_id' => 'Lot stok memakai kode standar material yang berbeda.',
                    ]);
                }

                foreach (['item_name', 'specification', 'size', 'unit', 'heat_no', 'mtc_no'] as $field) {
                    $matches = match ($field) {
                        'unit' => MaterialText::unit($data[$field] ?? null) === MaterialText::unit($stock->unit),
                        'size' => MaterialText::sizeMatches($data[$field] ?? null, $stock->size),
                        default => (string) ($data[$field] ?? '') === (string) $stock->{$field},
                    };

                    if (! empty($data[$field]) && ! $matches) {
                        throw ValidationException::withMessages([
                            $field => 'Data material harus sama dengan lot stok yang dipilih.',
                        ]);
                    }
                }

                $this->assertStockAvailable(
                    $stock,
                    (float) ($data['qty'] ?? 0),
                    (string) ($data['unit'] ?? $stock->unit)
                );

                $data['material_storing_id'] = $stock->id;
                $data['project_id'] = $data['project_id'] ?? $stock->project_id;
                $data['material_standard_id'] = $data['material_standard_id'] ?? $stock->material_standard_id;
                $data['item_name'] = $data['item_name'] ?? $stock->item_name;
                $data['description'] = $data['description'] ?? $stock->item_name;
                $data['specification'] = $data['specification'] ?? $stock->specification;
                $data['size'] = $stock->size ?: ($data['size'] ?? null);
                $data['schedule_rating'] = $data['schedule_rating'] ?? $stock->schedule_rating;
                $data['vendor'] = $data['vendor'] ?? $stock->receiving?->vendor;
                $data['unit'] = $stock->unit ?: ($data['unit'] ?? null);
                $data['heat_no'] = $data['heat_no'] ?? $stock->heat_no;
                $data['mtc_no'] = $data['mtc_no'] ?? $stock->mtc_no;

                // Lot lama yang belum punya kode standar ikut terisi saat
                // pertama kali dikaitkan ke standar dari BOM/receiving.
                if (! $stock->material_standard_id && ! empty($data['material_standard_id'])) {
                    $stock->update(['material_standard_id' => $data['material_standard_id']]);
                }
            }

            // Issuing terhadap BOM tidak boleh melebihi sisa kebutuhan, dan lot
            // yang dipakai harus cocok ukuran/satuan/standarnya dengan BOM.
            if ($stock && ! empty($data['bom_id'])) {
                $bom = BillOfMaterial::query()->lockForUpdate()->find($data['bom_id']);

                if ($bom) {
                    $this->assertBomCapacity($bom, (float) ($data['qty'] ?? 0));
                    $this->assertLotMatchesBom($stock, $bom);
                }
            }

            $data['status'] = 'ISSUED';
            $data['cancelled_at'] = null;
            $data['issue_no'] = $this->nextIssueNo((int) $data['project_id']);
            $issuing = MaterialIssuing::create($data);

            if ($stock) {
                $newOut = (float) $stock->stock_out + (float) $issuing->qty;
                $balance = (float) $stock->balance - (float) $issuing->qty;

                $stock->update([
                    'stock_out' => $newOut,
                    'balance' => $balance,
                    'status' => $balance > 0 ? 'AVAILABLE' : 'DEPLETED',
                    'last_movement_at' => now(),
                ]);

                $this->recordMovement(
                    $stock,
                    'OUT',
                    -(float) $issuing->qty,
                    $stock->unit,
                    $balance,
                    'issuing',
                    $issuing->id,
                    $user
                );
            }

            return $issuing->fresh();
        });
    }

    /**
     * @param  array<string, mixed>  $data
     */
    public function updateIssuing(MaterialIssuing $issuing, array $data, User $user): MaterialIssuing
    {
        return DB::transaction(function () use ($issuing, $data, $user): MaterialIssuing {
            $locked = MaterialIssuing::query()->lockForUpdate()->findOrFail($issuing->id);

            if ($locked->status === 'CANCELLED') {
                throw ValidationException::withMessages([
                    'status' => 'Issuing yang sudah dibatalkan tidak bisa diubah.',
                ]);
            }

            // Nomor issuing milik server dan tidak berubah setelah terbit.
            unset($data['issue_no']);

            // Issuing yang sudah terikat BOM tidak boleh dilepas dari BOM-nya;
            // tanpa BOM, batas sisa kebutuhan tidak lagi diperiksa.
            if ($locked->bom_id && array_key_exists('bom_id', $data) && empty($data['bom_id'])) {
                throw ValidationException::withMessages([
                    'bom_id' => 'Issuing ini terikat ke baris BOM dan tidak bisa dilepas. Batalkan issuing lalu buat ulang bila perlu.',
                ]);
            }

            $bomChanged = array_key_exists('bom_id', $data)
                && (int) $data['bom_id'] !== (int) $locked->bom_id;

            // Link yang tidak dikirim ulang tetap dinilai dari BOM/drawing yang
            // sudah menempel, supaya drawing dan spool selalu turunan server.
            if (! array_key_exists('bom_id', $data) && $locked->bom_id) {
                $data['bom_id'] = $locked->bom_id;
            }
            if (empty($data['bom_id']) && empty($data['drawing_id']) && $locked->drawing_id) {
                $data['drawing_id'] = $locked->drawing_id;
            }

            $data = $this->resolveIssuingLinks($data + ['material_storing_id' => $locked->material_storing_id]);

            if (array_key_exists('material_storing_id', $data)
                && (int) $data['material_storing_id'] !== (int) $locked->material_storing_id) {
                throw ValidationException::withMessages([
                    'material_storing_id' => 'Lot stok tidak bisa diubah; batalkan issuing lalu buat ulang.',
                ]);
            }

            if (array_key_exists('material_standard_id', $data) && $locked->material_standard_id
                && (int) $data['material_standard_id'] !== (int) $locked->material_standard_id) {
                throw ValidationException::withMessages([
                    'material_standard_id' => 'Kode standar material mengikuti lot stok; batalkan issuing lalu buat ulang.',
                ]);
            }

            if ($locked->material_storing_id) {
                foreach (['item_name', 'specification', 'size', 'unit', 'heat_no', 'project_id'] as $field) {
                    if (array_key_exists($field, $data) && (string) $data[$field] !== (string) $locked->{$field}) {
                        throw ValidationException::withMessages([
                            $field => 'Data material mengikuti lot stok; buat issuing baru jika berbeda.',
                        ]);
                    }
                }
            }

            $newQty = array_key_exists('qty', $data) ? (float) $data['qty'] : (float) $locked->qty;
            $oldQty = (float) $locked->qty;
            $delta = $newQty - $oldQty;

            if ($newQty <= 0) {
                throw ValidationException::withMessages([
                    'qty' => 'Qty issuing harus lebih besar dari nol.',
                ]);
            }

            $effectiveBomId = array_key_exists('bom_id', $data) ? $data['bom_id'] : $locked->bom_id;
            if ($effectiveBomId) {
                $bom = BillOfMaterial::query()->lockForUpdate()->find($effectiveBomId);

                if ($bom) {
                    // Kecualikan issuing ini sendiri supaya kenaikan qty
                    // dihitung terhadap sisa kebutuhan, bukan total lama.
                    $this->assertBomCapacity($bom, $newQty, $locked->id);

                    if ($bomChanged && $locked->storing) {
                        $this->assertLotMatchesBom($locked->storing, $bom);
                    }
                }
            }

            if ($locked->material_storing_id) {
                $stock = MaterialStoring::query()->lockForUpdate()->findOrFail($locked->material_storing_id);

                if ($delta > 0) {
                    $this->assertStockAvailable($stock, $delta, (string) ($data['unit'] ?? $locked->unit));
                }

                $newOut = (float) $stock->stock_out + $delta;

                if ($newOut < -0.0001) {
                    throw ValidationException::withMessages([
                        'qty' => 'Qty issuing tidak valid untuk stok ini.',
                    ]);
                }

                $returnedQty = (float) MaterialReturn::query()->where('material_issuing_id', $locked->id)->sum('qty');
                if ($newQty + 0.0001 < $returnedQty) {
                    throw ValidationException::withMessages([
                        'qty' => 'Qty issuing tidak boleh lebih kecil dari qty yang sudah di-return ('.$returnedQty.').',
                    ]);
                }

                $balance = (float) $stock->balance - $delta;

                $stock->update([
                    'stock_out' => $newOut,
                    'balance' => $balance,
                    'status' => $balance > 0 ? 'AVAILABLE' : 'DEPLETED',
                    'last_movement_at' => now(),
                ]);

                if (abs($delta) > 0.0001) {
                    $this->recordMovement(
                        $stock,
                        'ADJUSTMENT',
                        -$delta,
                        $stock->unit,
                        $balance,
                        'issuing',
                        $locked->id,
                        $user,
                        $delta > 0 ? 'Qty issuing dinaikkan' : 'Qty issuing diturunkan'
                    );
                }
            }

            unset($data['material_storing_id'], $data['status'], $data['cancelled_at']);
            $data['qty'] = $newQty;
            $locked->update($data);

            return $locked->fresh();
        });
    }

    public function cancelIssuing(MaterialIssuing $issuing, User $user): MaterialIssuing
    {
        return DB::transaction(function () use ($issuing, $user): MaterialIssuing {
            $locked = MaterialIssuing::query()->lockForUpdate()->findOrFail($issuing->id);

            if ($locked->status === 'CANCELLED') {
                return $locked;
            }

            if (MaterialReturn::query()->where('material_issuing_id', $locked->id)->exists()) {
                throw ValidationException::withMessages([
                    'status' => 'Issuing sudah punya material return; tidak bisa dibatalkan. Gunakan return atau koreksi stok.',
                ]);
            }

            if ($locked->material_storing_id) {
                $stock = MaterialStoring::query()->lockForUpdate()->findOrFail($locked->material_storing_id);
                $qty = (float) $locked->qty;
                $newOut = max(0, (float) $stock->stock_out - $qty);
                $balance = (float) $stock->balance + ((float) $stock->stock_out - $newOut);

                $stock->update([
                    'stock_out' => $newOut,
                    'balance' => $balance,
                    'status' => $balance > 0 ? 'AVAILABLE' : 'DEPLETED',
                    'last_movement_at' => now(),
                ]);

                $this->recordMovement(
                    $stock,
                    'REVERSAL',
                    $qty,
                    $stock->unit,
                    $balance,
                    'issuing',
                    $locked->id,
                    $user,
                    'Issuing dibatalkan'
                );
            }

            $locked->update([
                'status' => 'CANCELLED',
                'cancelled_at' => now(),
            ]);

            return $locked->fresh();
        });
    }

    public function transferStock(
        MaterialStoring $stock,
        string $storageSite,
        string $storageType,
        string $location,
        User $user,
        ?string $notes = null
    ): MaterialStoring {
        return DB::transaction(function () use ($stock, $storageSite, $storageType, $location, $user, $notes): MaterialStoring {
            $locked = MaterialStoring::query()->lockForUpdate()->findOrFail($stock->id);
            $fromLocation = $locked->location_detail;
            $fromSite = $locked->storage_site ?: 'WORKSHOP';

            if ($fromSite === $storageSite && $locked->storage_type === $storageType && $locked->location_detail === $location) {
                return $locked;
            }

            if ($fromSite !== $storageSite) {
                $siteNames = SystemParameter::query()->where('category', 'storage_site')
                    ->whereIn('code', [$fromSite, $storageSite])->pluck('name', 'code');
                $siteNote = 'Lokasi simpan: '.($siteNames[$fromSite] ?? $fromSite).' → '.($siteNames[$storageSite] ?? $storageSite);
                $notes = $notes ? "{$siteNote}. {$notes}" : $siteNote;
            }

            $locked->update([
                'storage_site' => $storageSite,
                'storage_type' => $storageType,
                'location_detail' => $location,
                'last_movement_at' => now(),
            ]);

            $this->recordMovement(
                $locked,
                'TRANSFER',
                (float) $locked->balance,
                $locked->unit,
                (float) $locked->balance,
                'transfer',
                $locked->id,
                $user,
                $notes,
                $fromLocation,
                $location
            );

            return $locked->fresh();
        });
    }

    /**
     * Stock-in hanya menggeser selisih qty inspeksi, sehingga qty dari
     * material return yang sudah masuk ke stock_in tidak ikut tertimpa.
     */
    private function stockIn(
        MaterialReceiving $receiving,
        MaterialInspection $inspection,
        float $qty,
        float $previousAcceptedQty,
        User $user
    ): MaterialStoring {
        $stock = MaterialStoring::query()
            ->where('receiving_id', $receiving->id)
            ->lockForUpdate()
            ->first();

        $oldIn = $stock ? (float) $stock->stock_in : 0.0;
        $oldOut = $stock ? (float) $stock->stock_out : 0.0;
        $delta = $stock ? $qty - $previousAcceptedQty : $qty;

        if ($stock && $oldOut > 0 && abs($delta) > 0.0001) {
            throw ValidationException::withMessages([
                'accepted_qty' => 'Stok sudah keluar; qty inspeksi tidak bisa diubah.',
            ]);
        }

        $balance = $stock ? (float) $stock->balance + $delta : $qty;

        // Lot yang sudah dipindah gudang tidak boleh kembali ke lokasi awal
        // penerimaan hanya karena laporan inspeksinya disunting.
        $keepsLocation = $stock && $stock->status !== 'VOID';

        $attributes = [
            'project_id' => $receiving->project_id,
            'receiving_id' => $receiving->id,
            'item_code' => $stock?->item_code ?? $this->lotCode($receiving),
            'line_no' => $receiving->line_no,
            'heat_no' => $receiving->heat_no,
            'mtc_no' => $receiving->mtc_no,
            'item_name' => $receiving->item_name,
            'category' => $receiving->category ?: ($stock?->category ?? 'PIPE'),
            'material_standard_id' => $receiving->material_standard_id ?? $stock?->material_standard_id,
            'specification' => $receiving->specification,
            'size' => $receiving->size,
            'schedule_rating' => $receiving->schedule_rating,
            'storage_type' => $keepsLocation ? $stock->storage_type : $receiving->storage_type,
            'storage_site' => ($keepsLocation ? $stock->storage_site : $receiving->storage_site) ?: 'WORKSHOP',
            'location_detail' => $keepsLocation ? $stock->location_detail : $receiving->storage_location,
            'stock_in' => $oldIn + $delta,
            'stock_out' => $oldOut,
            'balance' => $balance,
            'status' => $balance > 0 ? 'AVAILABLE' : 'DEPLETED',
            'last_movement_at' => now(),
            'unit' => $receiving->unit ?: 'pcs',
            'min_stock_alert' => $stock?->min_stock_alert ?? 0,
            'mapping_doc_url' => $stock?->mapping_doc_url,
            'department_id' => $receiving->department_id,
        ];

        if ($stock) {
            $stock->update($attributes);
        } else {
            $stock = MaterialStoring::create($attributes);
        }

        if (abs($delta) > 0.0001) {
            $this->recordMovement(
                $stock,
                $delta > 0 ? 'IN' : 'ADJUSTMENT',
                $delta,
                $stock->unit,
                $balance,
                'inspection',
                $inspection->id,
                $user
            );
        }

        return $stock->fresh();
    }

    private function voidStockIfUnused(
        MaterialReceiving $receiving,
        MaterialInspection $inspection,
        User $user
    ): void {
        $stock = MaterialStoring::query()
            ->where('receiving_id', $receiving->id)
            ->lockForUpdate()
            ->first();

        if (! $stock) {
            return;
        }

        if ((float) $stock->stock_out > 0) {
            throw ValidationException::withMessages([
                'result' => 'Stok sudah keluar; batalkan issuing sebelum mengubah hasil inspeksi.',
            ]);
        }

        $oldIn = (float) $stock->stock_in;

        $stock->update([
            'stock_in' => 0,
            'stock_out' => 0,
            'balance' => 0,
            'status' => 'VOID',
            'last_movement_at' => now(),
        ]);

        if ($oldIn > 0) {
            $this->recordMovement(
                $stock,
                'REVERSAL',
                -$oldIn,
                $stock->unit,
                0,
                'inspection',
                $inspection->id,
                $user,
                'Material tidak lolos inspeksi'
            );
        }
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function resolveStockForIssuing(array $data, User $user): ?MaterialStoring
    {
        if (! empty($data['material_storing_id'])) {
            return MaterialStoring::query()->findOrFail((int) $data['material_storing_id']);
        }

        $query = MaterialStoring::query()
            ->where('status', 'AVAILABLE')
            ->where('balance', '>', 0);

        // Fallback hanya boleh memilih lot milik departemen pengguna, supaya
        // Material Control tidak mendapat lot departemen lain lalu gagal 422.
        if (! $user->isSuperAdmin()) {
            $query->where('department_id', $user->department_id);
        }

        foreach (['project_id', 'material_standard_id', 'item_name', 'specification', 'size', 'heat_no'] as $field) {
            if (! empty($data[$field])) {
                $query->where($field, $data[$field]);
            }
        }

        return $query->orderBy('id')->first();
    }

    /**
     * Normalisasi link drawing/BOM pada payload issuing. BOM adalah sumber
     * requirement; kolom teks hanya diisi bila klien belum mengirim nilainya.
     *
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function resolveIssuingLinks(array $data): array
    {
        $hasExplicitStock = ! empty($data['material_storing_id']);

        if (empty($data['bom_id'])) {
            if (empty($data['drawing_id'])) {
                return $data;
            }

            $drawing = Drawing::query()->find($data['drawing_id']);

            if (! $drawing) {
                throw ValidationException::withMessages([
                    'drawing_id' => 'Drawing tidak ditemukan.',
                ]);
            }

            if (! empty($data['project_id']) && (int) $data['project_id'] !== (int) $drawing->project_id) {
                throw ValidationException::withMessages([
                    'drawing_id' => 'Drawing berasal dari project yang berbeda.',
                ]);
            }

            $data['drawing_no'] = $drawing->drawing_no;
            $data['project_id'] = $data['project_id'] ?? $drawing->project_id;

            return $data;
        }

        $bom = BillOfMaterial::query()->with('drawing')->find($data['bom_id']);

        if (! $bom) {
            throw ValidationException::withMessages([
                'bom_id' => 'Baris BOM tidak ditemukan.',
            ]);
        }

        if (! empty($data['project_id']) && (int) $data['project_id'] !== (int) $bom->project_id) {
            throw ValidationException::withMessages([
                'project_id' => 'BOM berasal dari project yang berbeda.',
            ]);
        }

        if (! empty($data['project_id']) && $bom->project_id && (int) $data['project_id'] !== (int) $bom->project_id) {
            throw ValidationException::withMessages([
                'project_id' => 'BOM berasal dari project yang berbeda.',
            ]);
        }

        if (! empty($data['drawing_id']) && $bom->drawing_id && (int) $data['drawing_id'] !== (int) $bom->drawing_id) {
            throw ValidationException::withMessages([
                'drawing_id' => 'BOM tidak terhubung ke drawing yang dipilih.',
            ]);
        }

        if (! empty($data['material_standard_id']) && $bom->material_standard_id
            && (int) $data['material_standard_id'] !== (int) $bom->material_standard_id) {
            throw ValidationException::withMessages([
                'material_standard_id' => 'Lot stok tidak sesuai kode standar material pada BOM.',
            ]);
        }

        // Drawing dan spool tujuan adalah turunan BOM, bukan isian klien.
        $drawing = $bom->drawing
            ?? (! empty($data['drawing_id']) ? Drawing::query()->find($data['drawing_id']) : null);
        $data['drawing_id'] = $drawing?->id;
        $data['drawing_no'] = $drawing?->drawing_no;
        if (filled($bom->spool_no)) {
            $data['target_spool_no'] = $bom->spool_no;
        }
        $data['material_standard_id'] = $data['material_standard_id'] ?? $bom->material_standard_id;
        $data['project_id'] = $data['project_id'] ?? $bom->project_id;

        if (! $hasExplicitStock) {
            $data['item_name'] = $data['item_name'] ?? $bom->description;
            $data['description'] = $data['description'] ?? $bom->description;
            $data['specification'] = $data['specification'] ?? $bom->material_spec;
            $data['size'] = $data['size'] ?? $bom->size;
            $data['schedule_rating'] = $data['schedule_rating'] ?? $bom->rating_sch;
            $data['unit'] = $data['unit'] ?? $bom->unit;
        }

        return $data;
    }

    /**
     * Sisa kebutuhan BOM = qty BOM - (total issuing aktif - yang dikembalikan).
     * Issuing yang sedang diedit dikecualikan agar kenaikan qty dihitung benar.
     */
    private function assertBomCapacity(BillOfMaterial $bom, float $qty, ?int $excludeIssuingId = null): void
    {
        $issuings = MaterialIssuing::query()
            ->where('bom_id', $bom->id)
            ->where('status', 'ISSUED')
            ->when($excludeIssuingId, fn ($query) => $query->where('id', '!=', $excludeIssuingId));
        $issued = (float) (clone $issuings)->sum('qty')
            - (float) MaterialReturn::query()->whereIn('material_issuing_id', (clone $issuings)->select('id'))->sum('qty');

        if ($excludeIssuingId) {
            $qty -= (float) MaterialReturn::query()->where('material_issuing_id', $excludeIssuingId)->sum('qty');
        }

        $required = (float) $bom->qty;
        if ($issued + $qty > $required + 0.0001) {
            $remaining = max(0, $required - $issued);

            throw ValidationException::withMessages([
                'qty' => 'Qty melebihi sisa kebutuhan BOM. Sisa '.rtrim(rtrim(number_format($remaining, 2, ',', '.'), '0'), ',').' '.($bom->unit ?: '').'.',
            ]);
        }
    }

    /**
     * Lot yang dipakai harus cocok dengan ukuran, satuan, dan standar BOM.
     */
    private function assertLotMatchesBom(MaterialStoring $stock, BillOfMaterial $bom): void
    {
        if (! MaterialText::sizeMatches($bom->size, $stock->size)) {
            throw ValidationException::withMessages([
                'material_storing_id' => 'Lot stok tidak sesuai ukuran BOM ('.$bom->size.' vs '.$stock->size.').',
            ]);
        }

        $bomUnit = MaterialText::unit($bom->unit);
        $lotUnit = MaterialText::unit($stock->unit);
        if ($bomUnit !== '' && $lotUnit !== '' && $bomUnit !== $lotUnit) {
            throw ValidationException::withMessages([
                'material_storing_id' => 'Lot stok tidak sesuai satuan BOM ('.$bom->unit.' vs '.$stock->unit.').',
            ]);
        }

        if ($bom->material_standard_id && $stock->material_standard_id
            && (int) $bom->material_standard_id !== (int) $stock->material_standard_id) {
            throw ValidationException::withMessages([
                'material_storing_id' => 'Lot stok memakai kode standar material yang berbeda dari BOM.',
            ]);
        }
    }

    private function assertStockAvailable(MaterialStoring $stock, float $qty, string $unit): void
    {
        if ($qty <= 0) {
            throw ValidationException::withMessages([
                'qty' => 'Qty issuing harus lebih besar dari nol.',
            ]);
        }

        if ($stock->status !== 'AVAILABLE') {
            throw ValidationException::withMessages([
                'material_storing_id' => 'Lot stok tidak tersedia untuk issuing.',
            ]);
        }

        if ((float) $stock->balance + 0.0001 < $qty) {
            throw ValidationException::withMessages([
                'qty' => 'Stok tidak cukup. Sisa '.$stock->balance.' '.$stock->unit.'.',
            ]);
        }

        if (MaterialText::unit($unit) !== MaterialText::unit($stock->unit)) {
            throw ValidationException::withMessages([
                'unit' => 'Satuan issuing harus sama dengan satuan stok ('.$stock->unit.').',
            ]);
        }
    }

    public function recordOpeningStock(MaterialStoring $stock, User $user, ?string $reason = null): void
    {
        $stockIn = (float) $stock->stock_in;
        $stockOut = (float) $stock->stock_out;
        $unit = (string) ($stock->unit ?: 'pcs');
        $note = 'Stok awal (opening)'.($reason ? ': '.$reason : '');

        if ($stockIn > 0) {
            $this->recordMovement(
                $stock,
                'OPENING',
                $stockIn,
                $unit,
                $stockIn,
                'manual',
                $stock->id,
                $user,
                $note
            );
        }

        if ($stockOut > 0) {
            $this->recordMovement(
                $stock,
                'OPENING',
                -$stockOut,
                $unit,
                $stockIn - $stockOut,
                'manual',
                $stock->id,
                $user,
                $note
            );
        }
    }

    /**
     * Qty movement bertanda sesuai pengaruhnya pada saldo: masuk positif,
     * keluar negatif. TRANSFER dan RETURN_DAMAGED/SCRAP tidak mengubah saldo
     * dan mencatat qty fisiknya saja.
     */
    private function recordMovement(
        MaterialStoring $stock,
        string $type,
        float $qty,
        string $unit,
        float $balanceAfter,
        string $referenceType,
        ?int $referenceId,
        User $user,
        ?string $notes = null,
        ?string $fromLocation = null,
        ?string $toLocation = null
    ): MaterialStockMovement {
        return MaterialStockMovement::create([
            'project_id' => $stock->project_id,
            'material_storing_id' => $stock->id,
            'type' => $type,
            'qty' => $qty,
            'unit' => $unit,
            'balance_after' => $balanceAfter,
            'reference_type' => $referenceType,
            'reference_id' => $referenceId,
            'from_location' => $fromLocation,
            'to_location' => $toLocation,
            'notes' => $notes,
            'department_id' => $stock->department_id,
            'created_by' => $user->id,
            'occurred_at' => now(),
        ]);
    }

    /**
     * Nomor issuing MIS-{job_no}-NNN, dibuat di dalam transaksi issuing.
     * Baris project dikunci supaya dua issuing bersamaan tidak mendapat
     * nomor yang sama.
     */
    private function nextIssueNo(int $projectId): string
    {
        $project = Project::query()->lockForUpdate()->find($projectId);
        $jobNo = preg_replace('/\s+/', '', (string) ($project?->job_no ?? '')) ?: 'P'.$projectId;
        $prefix = "MIS-{$jobNo}-";

        $last = MaterialIssuing::query()
            ->where('issue_no', 'like', str_replace(['%', '_'], ['\%', '\_'], $prefix).'%')
            ->pluck('issue_no')
            ->map(fn (string $number): int => (int) substr($number, strlen($prefix)))
            ->max() ?? 0;

        do {
            $last++;
            $number = $prefix.str_pad((string) $last, 3, '0', STR_PAD_LEFT);
        } while (MaterialIssuing::query()->where('issue_no', $number)->exists());

        return $number;
    }

    private function lotCode(MaterialReceiving $receiving): string
    {
        return 'LOT-'.str_pad((string) $receiving->id, 6, '0', STR_PAD_LEFT);
    }
}

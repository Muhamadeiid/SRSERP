<?php

namespace Tests\Feature;

use App\Models\IncomingGoodsInspection;
use App\Models\Prf;
use App\Models\PrfApproval;
use App\Models\PrfItem;
use App\Models\ProcurementSupplier;
use App\Models\PurchaseOrder;
use App\Models\PurchaseOrderItem;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class MasterControlSheetTest extends TestCase
{
    use DatabaseTransactions;

    public function test_a_po_can_be_received_over_several_igis_and_the_master_list_adds_them_up(): void
    {
        $requester = $this->user('staff', 'maintenance');
        $prf = Prf::create([
            'prf_number' => 'PRF-EG1-2098-' . Str::upper(Str::random(5)),
            'requested_by' => $requester->id,
            'date' => '2098-01-10',
            'material_category' => ['Consumables'],
            'status' => 'approved',
        ]);
        $item = PrfItem::create(['prf_id' => $prf->id, 'sn' => 1, 'description' => 'Gloves', 'quantity' => 10, 'unit' => 'pcs', 'required_by_date' => '2098-02-01']);
        $supplier = ProcurementSupplier::create([
            'supplier_number' => 'SUP-M-' . Str::upper(Str::random(8)), 'company_name' => 'Master Supplier ' . Str::random(4),
            'status' => 'approved', 'origin' => 'Germany',
        ]);

        $this->user('procurement', 'procurement');
        Sanctum::actingAs($admin = $this->user('admin', 'admin'));
        // No vendor yet: Egypt / Local by default.
        $row = collect($this->getJson('/api/procurement/master-control')->json('data.rows'))->firstWhere('id', "S{$item->id}")['data'];
        $this->assertSame(['Egypt', 'Local'], [$row['L'], $row['M']]);

        $q = $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", [
            'supplier_id' => $supplier->id, 'received_date' => '2098-01-15',
            'items' => [['prf_item_id' => $item->id, 'unit_price' => 7]],
        ])->assertCreated()->json('data');
        $po = $this->postJson('/api/procurement/pos', [
            'prf_id' => $prf->id, 'selected_quotation_id' => $q['id'],
            'items' => [['prf_item_id' => $item->id, 'item_description' => 'Gloves', 'qty' => 10, 'unit_price' => 7]],
        ])->assertCreated()->json('data');
        PurchaseOrder::whereKey($po['id'])->update(['status' => 'received', 'approval_status' => 'approved']);
        $poItemId = PurchaseOrder::find($po['id'])->items()->value('id');

        $igi = fn (float $qty) => $this->postJson('/api/procurement/igis', [
            'po_id' => $po['id'], 'date' => '2098-02-05',
            'items' => [['po_item_id' => $poItemId, 'description' => 'Gloves', 'qty_received' => $qty]],
        ]);

        // First delivery 6, second 4; a third one has nothing left to receive.
        $first = $igi(6)->assertCreated()->json('data');
        $igi(5)->assertStatus(422);
        $second = $igi(4)->assertCreated()->json('data');
        $igi(1)->assertStatus(422);
        $this->assertNotSame($first['igi_number'], $second['igi_number']);

        $show = $this->getJson("/api/procurement/pos/{$po['id']}")->assertOk()->json('data');
        $this->assertCount(2, $show['igis']);
        $this->assertEquals(0, $show['remaining_qty']);

        $data = $this->getJson('/api/procurement/master-control')->assertOk()->json('data');
        $row = collect($data['rows'])->firstWhere('id', "S{$item->id}")['data'];
        $this->assertSame($po['po_number'], $row['N']);
        $this->assertSame('Germany', $row['L']);
        $this->assertSame('Foreign', $row['M']);
        $this->assertSame('Maintenance', $row['P']);   // from the requester until edited
        // Nothing is accepted before the IGI has its final approval.
        $this->assertEquals(0, $row['AA']);
        $this->assertEquals(10, $row['AC']);
        IncomingGoodsInspection::whereKey($first['id'])->update(['status' => 'approved', 'approval_status' => 'approved']);
        $this->assertEquals([6, 4], [$this->line($item)['AA'], $this->line($item)['AC']]);
        IncomingGoodsInspection::whereKey($second['id'])->update(['status' => 'approved', 'approval_status' => 'approved']);
        $this->assertEquals([10, 0], [$this->line($item)['AA'], $this->line($item)['AC']]);
        $this->assertEquals([1, 1], [$row['U'], $row['V']]);
        $this->assertSame(User::where('is_active', true)->where('role', 'procurement')->orderBy('id')->value('name'), $row['W']);
        $this->assertSame('2098-01-10', $row['H']);   // same as the MRF date
        $this->assertSame('2098-01-15', $row['I']);   // the date on the quotation
        $url = "/api/procurement/master-control/items/{$item->id}/quotation-received";
        $this->patchJson($url, ['date' => '2098-01-17'])->assertStatus(422);   // comes from the quotation
        $other = PrfItem::create(['prf_id' => $prf->id, 'sn' => 2, 'description' => 'Boots', 'quantity' => 1, 'unit' => 'pcs']);
        $otherUrl = "/api/procurement/master-control/items/{$other->id}/quotation-received";
        $this->patchJson($otherUrl, ['date' => '2098-01-09'])->assertStatus(422);
        $this->patchJson($otherUrl, ['date' => '2098-01-17'])->assertOk();
        $this->assertSame('2098-01-17', $this->line($other)['I']);
        $this->assertStringContainsString($second['igi_number'], $row['X']);

        // Department can be changed by Procurement; old Excel rows come first.
        $this->patchJson("/api/procurement/master-control/prfs/{$prf->id}/department", ['department' => 'CM'])->assertOk();
        $this->postJson('/api/procurement/master-control/import', ['rows' => [
            ['A' => 1, 'B' => 'Old item', 'E' => 'PRF-EG1-001', 'Q' => 3, 'AA' => 3, 'AC' => 0],
            ['A' => 2, 'B' => '', 'E' => ''],
        ]])->assertOk()->assertJsonPath('data.imported', 1);
        $data = $this->getJson('/api/procurement/master-control')->assertOk()->json('data');
        $this->assertSame('legacy', $data['rows'][0]['source']);
        $this->assertSame('CM', collect($data['rows'])->firstWhere('id', "S{$item->id}")['data']['P']);

        // Staff cannot read it; Procurement cannot import.
        Sanctum::actingAs($requester);
        $this->getJson('/api/procurement/master-control')->assertForbidden();
        $this->patchJson($url, ['date' => '2098-01-17'])->assertForbidden();
        Sanctum::actingAs($this->user('procurement', 'procurement'));
        $this->postJson('/api/procurement/master-control/import', ['rows' => [['B' => 'x']]])->assertForbidden();
    }

    public function test_only_cancellations_after_approval_show_as_cancelled(): void
    {
        $requester = $this->user('staff', 'maintenance');
        Sanctum::actingAs($this->user('admin', 'admin'));
        $make = function (string $status) use ($requester) {
            $prf = Prf::create([
                'prf_number' => 'PRF-T-' . Str::upper(Str::random(8)), 'requested_by' => $requester->id,
                'date' => '2098-01-10', 'material_category' => ['Consumables'], 'status' => $status,
            ]);
            return [$prf, PrfItem::create(['prf_id' => $prf->id, 'sn' => 1, 'description' => 'Tape', 'quantity' => 5, 'unit' => 'pcs'])];
        };
        $order = function ($prf, $item, string $status, string $approval) use ($requester) {
            $po = PurchaseOrder::create([
                'po_number' => 'POF-T-' . Str::upper(Str::random(8)), 'prf_id' => $prf->id, 'created_by' => $requester->id,
                'date' => '2098-01-20', 'vendor' => 'Test Vendor', 'status' => $status, 'approval_status' => $approval,
            ]);
            PurchaseOrderItem::create(['po_id' => $po->id, 'prf_item_id' => $item->id, 'no' => 1, 'item_description' => 'Tape', 'qty' => 5, 'unit' => 'pcs']);
            return $po;
        };

        // PRF: cancelled (or merged) before the final approval is not in the sheet.
        [$prf, $item] = $make('cancelled');
        $this->assertNull($this->line($item));
        PrfApproval::create(['prf_id' => $prf->id, 'role' => 'depot_manager', 'action' => 'approved', 'approver_id' => $requester->id, 'acted_at' => now()]);
        $this->assertNull($this->line($item)['AC']);   // empty = Cancelled in the sheet

        // PO cancelled before approval: the item is simply waiting again.
        [$prf, $item] = $make('approved');
        $order($prf, $item, 'cancelled', 'draft');
        $this->assertNull($this->line($item)['N']);
        $this->assertEquals(5, $this->line($item)['AC']);

        // After approval: Cancelled, until a new PO is made.
        $void = $order($prf, $item, 'cancelled', 'approved');
        $this->assertSame($void->po_number, $this->line($item)['N']);
        $this->assertNull($this->line($item)['AC']);
        $new = $order($prf, $item, 'draft', 'draft');
        $this->assertSame($new->po_number, $this->line($item)['N']);
        $this->assertEquals(5, $this->line($item)['AC']);
    }

    private function line(PrfItem $item): ?array
    {
        return collect($this->getJson('/api/procurement/master-control')->assertOk()->json('data.rows'))
            ->firstWhere('id', "S{$item->id}")['data'] ?? null;
    }

    private function user(string $role, string $department): User
    {
        $suffix = Str::lower(Str::random(10));
        return User::create([
            'name' => ucfirst($role) . " Master {$suffix}", 'email' => "master-{$role}-{$suffix}@example.test",
            'password' => bcrypt('test-only'), 'role' => $role, 'department' => $department, 'is_active' => true,
        ]);
    }
}

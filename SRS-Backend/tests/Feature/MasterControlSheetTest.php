<?php

namespace Tests\Feature;

use App\Models\Prf;
use App\Models\PrfItem;
use App\Models\ProcurementSupplier;
use App\Models\PurchaseOrder;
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
        $this->assertEquals(10, $row['AA']);
        $this->assertEquals(0, $row['AC']);
        $this->assertSame('2098-01-10', $row['H']);   // same as the MRF date
        $this->assertNull($row['I']);                 // typed by Procurement, not taken from the quotation
        $url = "/api/procurement/master-control/items/{$item->id}/quotation-received";
        $this->patchJson($url, ['date' => '2098-01-09'])->assertStatus(422);
        $this->patchJson($url, ['date' => '2098-01-17'])->assertOk();
        $row = collect($this->getJson('/api/procurement/master-control')->json('data.rows'))->firstWhere('id', "S{$item->id}")['data'];
        $this->assertSame('2098-01-17', $row['I']);
        $this->patchJson($url, ['date' => null])->assertOk();
        $this->assertNull($item->fresh()->quotation_received_date);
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

    private function user(string $role, string $department): User
    {
        $suffix = Str::lower(Str::random(10));
        return User::create([
            'name' => ucfirst($role) . " Master {$suffix}", 'email' => "master-{$role}-{$suffix}@example.test",
            'password' => bcrypt('test-only'), 'role' => $role, 'department' => $department, 'is_active' => true,
        ]);
    }
}

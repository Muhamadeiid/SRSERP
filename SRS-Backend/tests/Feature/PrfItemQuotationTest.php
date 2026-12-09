<?php

namespace Tests\Feature;

use App\Models\Prf;
use App\Models\PrfItem;
use App\Models\ProcurementSupplier;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class PrfItemQuotationTest extends TestCase
{
    use DatabaseTransactions;

    public function test_a_prf_split_across_quotations_gets_one_po_each_and_completes_when_all_items_are_quoted(): void
    {
        [$prf, $items] = $this->prfWithItems(3);
        $supplierA = $this->supplier();
        $supplierB = $this->supplier();
        Sanctum::actingAs($this->user('admin'));

        // First quotation: items 1 and 2 only.
        $q1 = $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", [
            'supplier_id' => $supplierA->id,
            'received_date' => now()->toDateString(),
            'expiry_date' => now()->addMonth()->toDateString(),
            'delivery_time' => '2 weeks',
            'items' => [
                ['prf_item_id' => $items[0]->id, 'unit_price' => 10],
                ['prf_item_id' => $items[1]->id, 'unit_price' => 2.5],
            ],
        ])->assertCreated()
            ->assertJsonPath('data.price_before_vat', 25) // 2*10 + 2*2.5
            ->assertJsonPath('data.supplier_address', 'Cairo')
            ->assertJsonPath('prf_status', 'approved')
            ->json('data');
        $this->assertCount(2, $q1['items']);

        // An item cannot be quoted twice.
        $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", [
            'supplier_id' => $supplierB->id,
            'received_date' => now()->toDateString(),
            'items' => [['prf_item_id' => $items[1]->id, 'unit_price' => 1]],
        ])->assertStatus(422);

        // Manual Complete is blocked while an item still has no quotation.
        $this->postJson("/api/procurement/prfs/{$prf->id}/complete")->assertStatus(422);

        // Second quotation with the last item → PRF completes itself.
        $q2 = $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", [
            'supplier_id' => $supplierB->id,
            'received_date' => now()->toDateString(),
            'items' => [['prf_item_id' => $items[2]->id, 'unit_price' => 7]],
        ])->assertCreated()->assertJsonPath('prf_status', 'completed')->json('data');
        $this->assertSame('completed', $prf->fresh()->status);

        // Each quotation becomes its own PO, even though the PRF is Completed.
        Sanctum::actingAs($this->user('admin'));
        $po1 = $this->postJson('/api/procurement/pos', $this->poPayload($prf, $q1))->assertCreated()->json('data');
        $po2 = $this->postJson('/api/procurement/pos', $this->poPayload($prf, $q2))->assertCreated()->json('data');
        $this->assertNotSame($po1['po_number'], $po2['po_number']);
        $this->assertCount(2, $po1['items']);
        $this->assertCount(1, $po2['items']);

        // Not a second PO for the same quotation, and not another quotation's items.
        $this->postJson('/api/procurement/pos', $this->poPayload($prf, $q1))->assertStatus(422);
        $wrong = $this->poPayload($prf, $q2);
        $wrong['items'][0]['prf_item_id'] = $items[0]->id;
        $this->postJson('/api/procurement/pos', $wrong)->assertStatus(422);

        // A quotation with a PO cannot be removed.
        Sanctum::actingAs($this->user('admin'));
        $this->deleteJson("/api/procurement/prfs/{$prf->id}/quotations/{$q1['id']}")->assertStatus(422);

        // The control log has one row per PO.
        $rows = collect($this->getJson('/api/procurement/control-log')->assertOk()->json('data'))->where('prf_id', $prf->id);
        $this->assertCount(2, $rows);
    }

    public function test_removing_a_quotation_reopens_a_completed_prf(): void
    {
        [$prf, $items] = $this->prfWithItems(1);
        Sanctum::actingAs($this->user('admin'));

        $q = $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", [
            'supplier_id' => $this->supplier()->id,
            'received_date' => now()->toDateString(),
            'items' => [['prf_item_id' => $items[0]->id, 'unit_price' => 5]],
        ])->assertCreated()->assertJsonPath('prf_status', 'completed')->json('data');

        $this->deleteJson("/api/procurement/prfs/{$prf->id}/quotations/{$q['id']}")
            ->assertOk()->assertJsonPath('prf_status', 'approved');
        $this->assertNull($prf->fresh()->completed_at);
    }

    public function test_quotations_need_an_approved_prf_and_procurement(): void
    {
        [$prf, $items] = $this->prfWithItems(1, 'pending_depot');
        $payload = [
            'supplier_id' => $this->supplier()->id,
            'received_date' => now()->toDateString(),
            'items' => [['prf_item_id' => $items[0]->id, 'unit_price' => 5]],
        ];

        Sanctum::actingAs($this->user('admin'));
        $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", $payload)->assertStatus(422);

        $prf->update(['status' => 'approved']);
        Sanctum::actingAs($this->user('staff'));
        $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", $payload)->assertForbidden();
    }

    public function test_item_quotations_are_only_for_roles_with_the_trial_permission(): void
    {
        [$prf, $items] = $this->prfWithItems(2);
        $supplier = $this->supplier();
        Sanctum::actingAs($this->user('procurement'));

        // Procurement (no permission yet) cannot add an item quotation...
        $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", [
            'supplier_id' => $supplier->id,
            'received_date' => now()->toDateString(),
            'items' => [['prf_item_id' => $items[0]->id, 'unit_price' => 5]],
        ])->assertForbidden();

        // ...but keeps the older whole-PRF quotation.
        $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", [
            'supplier_id' => $supplier->id,
            'price_before_vat' => 1000,
            'technical_compliant' => true,
            'ehs_compliant' => true,
            'selected' => true,
        ])->assertCreated()->assertJsonPath('data.price_before_vat', 1000);
        $this->assertSame('approved', $prf->fresh()->status);

        // Granting the permission from the matrix opens it for Procurement.
        \Illuminate\Support\Facades\DB::table('role_permissions')->insert(['role' => 'procurement', 'permission_key' => 'procurement.item_quotations', 'created_at' => now(), 'updated_at' => now()]);
        Sanctum::actingAs($this->user('procurement'));
        $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", [
            'supplier_id' => $supplier->id,
            'received_date' => now()->toDateString(),
            'items' => [['prf_item_id' => $items[0]->id, 'unit_price' => 5]],
        ])->assertCreated();
    }

    private function poPayload(Prf $prf, array $quote): array
    {
        return [
            'prf_id' => $prf->id,
            'selected_quotation_id' => $quote['id'],
            'items' => collect($quote['items'])->map(fn ($it) => [
                'prf_item_id' => $it['prf_item_id'],
                'item_description' => $it['description'],
                'qty' => $it['qty'],
                'unit_price' => $it['unit_price'],
            ])->all(),
        ];
    }

    /** @return array{0: Prf, 1: array<int, PrfItem>} */
    private function prfWithItems(int $count, string $status = 'approved'): array
    {
        $prf = Prf::create([
            'prf_number' => 'PRF-EG1-2097-' . random_int(1000, 9999) . Str::upper(Str::random(3)),
            'requested_by' => $this->user('staff')->id,
            'date' => '2097-01-10',
            'material_category' => ['Components and Parts'],
            'status' => $status,
        ]);
        $items = [];
        for ($i = 1; $i <= $count; $i++) {
            $items[] = PrfItem::create(['prf_id' => $prf->id, 'sn' => $i, 'description' => "Item {$i}", 'quantity' => 2, 'unit' => 'pcs']);
        }
        return [$prf, $items];
    }

    private function supplier(): ProcurementSupplier
    {
        return ProcurementSupplier::create([
            'supplier_number' => 'SUP-T-' . Str::upper(Str::random(8)),
            'company_name' => 'Supplier ' . Str::random(5),
            'company_address' => 'Cairo',
            'contact_number' => '0100000000',
            'status' => 'approved',
        ]);
    }

    private function user(string $role): User
    {
        $suffix = Str::lower(Str::random(10));
        return User::create([
            'name' => ucfirst($role) . " Quote {$suffix}",
            'email' => "prf-quote-{$role}-{$suffix}@example.test",
            'password' => bcrypt('test-only'),
            'role' => $role,
            'department' => 'admin',
            'is_active' => true,
        ]);
    }
}

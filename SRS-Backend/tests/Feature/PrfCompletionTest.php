<?php

namespace Tests\Feature;

use App\Models\Prf;
use App\Models\PrfActivity;
use App\Models\PrfItem;
use App\Models\PurchaseOrder;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * PRF and PO statuses follow the POs and IGIs (decided 2026-12-27):
 * PRF Completed when every item is on a PO, Closed when every PO item is
 * received in approved IGIs; a PO turns Completed when all its items are.
 */
class PrfCompletionTest extends TestCase
{
    use DatabaseTransactions;

    public function test_prf_and_po_statuses_follow_the_pos_and_igis(): void
    {
        [$prf, $items] = $this->prfWithItems(2);
        Sanctum::actingAs($this->user('admin'));

        // Every item quoted is not enough any more: the PRF stays Approved.
        $supplier = $this->supplier();
        $quote = fn ($item) => $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", [
            'supplier_id' => $supplier->id, 'received_date' => '2096-12-01',
            'items' => [['prf_item_id' => $item->id, 'unit_price' => 5]],
        ])->assertCreated()->json('data');
        $q1 = $quote($items[0]);
        $q2 = $quote($items[1]);
        $this->assertSame('approved', $prf->fresh()->status);

        // One PO for item 1 only: still Approved.
        $po1 = $this->createPo($prf, $q1, $items[0]);
        $this->assertSame('approved', $prf->fresh()->status);

        // Item 2 on a PO too: Completed.
        $po2 = $this->createPo($prf, $q2, $items[1]);
        $prf->refresh();
        $this->assertSame('completed', $prf->status);
        $this->assertNotNull($prf->completed_at);
        $this->assertTrue(PrfActivity::where('prf_id', $prf->id)->where('action', 'completed')->exists());

        // Cancelling a PO takes it back to Approved; a new PO completes it again.
        $this->putJson("/api/procurement/pos/{$po2['id']}", ['status' => 'cancelled'])->assertOk();
        $prf->refresh();
        $this->assertSame('approved', $prf->status);
        $this->assertNull($prf->completed_at);
        $po2 = $this->createPo($prf, $q2, $items[1]);
        $this->assertSame('completed', $prf->fresh()->status);

        // Manual buttons no longer move it.
        $this->postJson("/api/procurement/prfs/{$prf->id}/close")->assertStatus(422);
        $this->postJson("/api/procurement/prfs/{$prf->id}/reopen")->assertStatus(422);
        $this->postJson("/api/procurement/prfs/{$prf->id}/igi-confirmation", ['confirmed' => true])->assertStatus(422);
        $this->assertSame('completed', $prf->fresh()->status);

        // PO 1 received in two approved IGIs: PO 1 Completed only after the second.
        foreach ([$po1, $po2] as $po) {
            PurchaseOrder::whereKey($po['id'])->update(['status' => 'received', 'approval_status' => 'approved']);
        }
        $this->approvedIgi($po1, 1);
        $this->assertSame('received', PurchaseOrder::find($po1['id'])->status);
        $this->assertSame('completed', $prf->fresh()->status);
        $this->approvedIgi($po1, 1);
        $this->assertSame('completed', PurchaseOrder::find($po1['id'])->status);
        $this->assertSame('completed', $prf->fresh()->status);

        // A rejected IGI does not count.
        $rejected = $this->igi($po2, 2);
        $this->postJson("/api/procurement/igis/{$rejected['id']}/decision", ['action' => 'reject'])->assertOk();
        $this->assertSame('received', PurchaseOrder::find($po2['id'])->status);
        $this->assertSame('completed', $prf->fresh()->status);

        // The last PO fully received: PO Completed and the PRF Closed with IGI done.
        $this->approvedIgi($po2, 2);
        $this->assertSame('completed', PurchaseOrder::find($po2['id'])->status);
        $prf->refresh();
        $this->assertSame('closed', $prf->status);
        $this->assertNotNull($prf->closed_at);
        $this->assertNotNull($prf->igi_confirmed_at);
        $this->getJson("/api/procurement/prfs/{$prf->id}")->assertOk()
            ->assertJsonPath('data.progress.items_with_po', 2)
            ->assertJsonPath('data.progress.all_received', true);

        // A completed PO cannot be cancelled.
        $this->putJson("/api/procurement/pos/{$po2['id']}", ['status' => 'cancelled'])->assertStatus(422);
    }

    public function test_other_roles_cannot_use_the_status_buttons(): void
    {
        [$prf] = $this->prfWithItems(1);
        foreach (['staff', 'material_controller', 'hr'] as $role) {
            Sanctum::actingAs($this->user($role));
            $this->postJson("/api/procurement/prfs/{$prf->id}/complete")->assertForbidden();
        }
        $this->assertSame('approved', $prf->fresh()->status);
    }

    public function test_prfs_that_never_had_a_po_keep_their_status(): void
    {
        Sanctum::actingAs($this->user('admin'));
        [$closed] = $this->prfWithItems(1, 'closed');
        [$completed] = $this->prfWithItems(1, 'completed');

        $this->artisan('prf:sync-status')->assertSuccessful();
        \App\Services\PrfProgress::sync($closed);

        $this->assertSame('closed', $closed->fresh()->status);
        $this->assertSame('completed', $completed->fresh()->status);
    }

    public function test_completed_prfs_show_in_the_list_filter(): void
    {
        Sanctum::actingAs($this->user('admin'));
        [$prf] = $this->prfWithItems(1, 'completed');

        $rows = $this->getJson('/api/procurement/prfs?status=completed')->assertOk()->json('data');
        $ids = collect($rows['data'] ?? $rows)->pluck('id');
        $this->assertContains($prf->id, $ids);
    }

    private function createPo(Prf $prf, array $quote, PrfItem $item): array
    {
        return $this->postJson('/api/procurement/pos', [
            'prf_id' => $prf->id,
            'selected_quotation_id' => $quote['id'],
            'items' => [['prf_item_id' => $item->id, 'item_description' => $item->description, 'qty' => 2, 'unit_price' => 5]],
        ])->assertCreated()->json('data');
    }

    private function igi(array $po, float $qty): array
    {
        $poItemId = PurchaseOrder::find($po['id'])->items()->value('id');
        $igi = $this->postJson('/api/procurement/igis', [
            'po_id' => $po['id'], 'date' => '2096-12-10',
            'items' => [[
                'po_item_id' => $poItemId, 'description' => 'Item', 'qty_received' => $qty,
                'compliant_po' => true, 'compliant_technical' => true, 'compliant_ehs' => true,
            ]],
        ])->assertCreated()->json('data');
        $this->postJson("/api/procurement/igis/{$igi['id']}/submit-approval")->assertOk();

        return $igi;
    }

    private function approvedIgi(array $po, float $qty): void
    {
        $igi = $this->igi($po, $qty);
        $this->putJson("/api/procurement/igis/{$igi['id']}", ['labels_applied_at' => now()->toDateTimeString()])->assertOk();
        for ($stage = 0; $stage < 6; $stage++) {
            $this->postJson("/api/procurement/igis/{$igi['id']}/decision", ['action' => 'approve'])->assertOk();
        }
        $this->assertSame('approved', \App\Models\IncomingGoodsInspection::find($igi['id'])->status);
    }

    private function prfWithItems(int $count, string $status = 'approved'): array
    {
        $prf = Prf::create([
            'prf_number' => 'PRF-EG1-2096-' . random_int(1000, 9999) . Str::upper(Str::random(3)),
            'requested_by' => $this->user('staff')->id,
            'date' => '2096-11-29',
            'material_category' => ['Components and Parts'],
            'status' => $status,
        ]);
        $items = [];
        for ($i = 1; $i <= $count; $i++) {
            $items[] = PrfItem::create(['prf_id' => $prf->id, 'sn' => $i, 'description' => "Item {$i}", 'quantity' => 2, 'unit' => 'pcs']);
        }

        return [$prf, $items];
    }

    private function supplier(): \App\Models\ProcurementSupplier
    {
        return \App\Models\ProcurementSupplier::create([
            'supplier_number' => 'SUP-C-' . Str::upper(Str::random(8)),
            'company_name' => 'Completion Supplier ' . Str::random(5),
            'status' => 'approved',
        ]);
    }

    private function user(string $role): User
    {
        $suffix = Str::lower(Str::random(10));

        return User::create([
            'name' => ucfirst($role) . " Completion {$suffix}",
            'email' => "prf-complete-{$role}-{$suffix}@example.test",
            'password' => bcrypt('test-only'),
            'role' => $role,
            'department' => 'admin',
            'is_active' => true,
        ]);
    }
}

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

    public function test_a_po_completes_when_the_requester_accepts_everything_delivered(): void
    {
        [$prf, $items] = $this->prfWithItems(1);
        $admin = $this->user('admin');
        $requester = User::find($prf->requested_by);
        Sanctum::actingAs($admin);
        $quote = $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", [
            'supplier_id' => $this->supplier()->id, 'received_date' => '2096-12-01',
            'items' => [['prf_item_id' => $items[0]->id, 'unit_price' => 5]],
        ])->assertCreated()->json('data');
        $po = $this->createPo($prf, $quote, $items[0]);
        $lineId = PurchaseOrder::find($po['id'])->items()->value('id');
        PurchaseOrder::whereKey($po['id'])->update(['status' => 'issued', 'approval_status' => 'approved', 'dispatched_at' => now()]);
        $url = "/api/procurement/pos/{$po['id']}";
        $status = fn () => PurchaseOrder::find($po['id'])->status;
        $row = fn () => collect($this->getJson('/api/procurement/pos?list=1')->assertOk()->json('data'))->firstWhere('id', $po['id']);
        // What the requester's dashboard card shows.
        $card = function () use ($prf, $requester, $admin) {
            Sanctum::actingAs($requester);
            $row = collect($this->getJson('/api/procurement/prfs?requester_dashboard=1')->assertOk()->json('data'))->firstWhere('id', $prf->id);
            Sanctum::actingAs($admin);

            return [$row['waiting_for_delivery'], count($row['pending_deliveries'])];
        };
        $this->assertSame([true, 0], $card());
        $deliver = function (float $qty, bool $accept) use ($url, $lineId, $admin, $requester, $row, $card) {
            Sanctum::actingAs($admin);
            $batch = $this->postJson("{$url}/deliveries", ['items' => [['id' => $lineId, 'qty' => $qty]]])->assertCreated()->json('batch_id');
            $this->assertTrue($row()['awaiting_requester']);
            $this->assertSame(1, $card()[1]);
            Sanctum::actingAs($requester);
            $igi = $this->postJson("{$url}/deliveries/{$batch}/decision", ['accepted' => $accept ? [$lineId] : []])->assertOk()->json('igi_id');
            Sanctum::actingAs($admin);
            $this->assertFalse($row()['awaiting_requester']);

            return $igi;
        };

        $this->assertNull($deliver(2, false));       // refused: nothing received
        $this->assertSame('issued', $status());
        $deliver(1, true);                           // half of it
        $this->assertSame('received', $status());
        $this->assertSame([true, 0], $card());       // the other half is still awaited
        // The requester's own view of the PO: quantities, never prices or the vendor.
        Sanctum::actingAs($this->user('staff'));
        $this->getJson($url)->assertForbidden();
        Sanctum::actingAs($requester);
        $view = $this->getJson($url)->assertOk()->assertJsonPath('data.receipt_only', true)->json('data');
        $this->assertEquals(1, $view['items'][0]['received_qty']);
        $this->assertSame($prf->prf_number, $view['prf_number']);
        $this->assertArrayNotHasKey('unit_price', $view['items'][0]);
        $this->assertArrayNotHasKey('vendor', $view);
        Sanctum::actingAs($admin);
        $igi = $deliver(1, true);                    // the rest: Completed, the IGI is still a draft
        $this->assertSame('completed', $status());
        $this->assertSame([false, 0], $card());
        $this->assertSame('completed', $prf->fresh()->status);   // the PRF closes with the approved IGI

        // Goods rejected later are due again.
        $this->postJson('/api/procurement/rejected-goods', [
            'igi_id' => $igi, 'item_description' => 'Item', 'quantity_affected' => 1, 'reason' => 'Damaged',
        ])->assertCreated();
        $this->assertSame('received', $status());
        $deliver(1, true);
        $this->assertSame('completed', $status());
    }

    public function test_items_recorded_together_go_to_the_requester_once_and_make_one_igi(): void
    {
        [$prf] = $this->prfWithItems(1);
        $admin = $this->user('admin');
        $requester = User::find($prf->requested_by);
        $po = PurchaseOrder::create([
            'prf_id' => $prf->id, 'date' => today(), 'status' => 'issued', 'approval_status' => 'approved',
            'dispatched_at' => now(), 'created_by' => $admin->id,
        ]);
        $ids = collect([1, 2, 3])->map(fn ($n) => $po->items()->create([
            'no' => $n, 'item_description' => "Together {$n}", 'qty' => 2, 'unit' => 'EA', 'unit_price' => 1,
        ])->id);
        $url = "/api/procurement/pos/{$po->id}/deliveries";
        $record = function ($ids) use ($url, $admin) {
            Sanctum::actingAs($admin);

            return $this->postJson($url, ['items' => $ids->map(fn ($id) => ['id' => $id, 'qty' => 2])->values()->all()])
                ->assertCreated()->json('batch_id');
        };

        // Three items recorded together: one notification, one batch, one IGI.
        $batch = $record($ids);
        $this->assertSame(1, \App\Models\Notification::where('user_id', $requester->id)->where('type', 'po_delivery')->count());
        $this->assertCount(1, $po->fresh()->delivery_batches);
        $this->assertCount(3, $po->fresh()->delivery_batches[0]['items']);
        // The third is refused, so the IGI holds the other two.
        Sanctum::actingAs($requester);
        $igi = $this->postJson("{$url}/{$batch}/decision", ['accepted' => $ids->take(2)->all()])->assertOk()->json('igi_id');
        $this->assertSame(1, $po->igis()->count());
        $this->assertEquals($ids->take(2)->all(), \App\Models\IgiItem::where('igi_id', $igi)->orderBy('id')->pluck('po_item_id')->all());
        $this->assertSame('received', $po->fresh()->status);

        // Its replacement is a separate delivery with its own IGI.
        $batch = $record($ids->slice(2));
        Sanctum::actingAs($requester);
        $this->postJson("{$url}/{$batch}/decision", ['accepted' => [$ids[2]]])->assertOk();
        $this->assertSame(2, $po->igis()->count());
        $this->assertSame('completed', $po->fresh()->status);
    }

    public function test_a_manual_mark_is_never_taken_back_by_the_automatic_status(): void
    {
        [$prf, $items] = $this->prfWithItems(2);
        Sanctum::actingAs($this->user('procurement'));
        $url = "/api/procurement/prfs/{$prf->id}";
        $this->postJson("{$url}/close")->assertStatus(422);     // one step at a time
        $this->postJson("{$url}/complete")->assertOk();
        $this->postJson("{$url}/close")->assertOk();
        $this->assertSame('closed', $prf->fresh()->status);
        $this->postJson("{$url}/reopen")->assertOk();           // a mistake can be undone
        $this->assertSame('completed', $prf->fresh()->status);
        $this->assertNull($prf->fresh()->closed_at);

        // A PO on one item only would give Approved: the manual mark stays.
        PurchaseOrder::create(['prf_id' => $prf->id, 'po_number' => 'POF-T-' . Str::random(8), 'date' => '2026-12-28', 'status' => 'draft', 'created_by' => auth()->id()])
            ->items()->create(['no' => 1, 'prf_item_id' => $items[0]->id, 'item_description' => 'x', 'qty' => 2, 'unit_price' => 5, 'total' => 10]);
        \App\Services\PrfProgress::sync($prf->fresh());
        $this->assertSame('completed', $prf->fresh()->status);

        // The rest follows on a second PO: received in full, it closes by itself.
        $summary = ['all_on_po' => true, 'all_received' => true];
        $this->assertSame('closed', \App\Services\PrfProgress::target($prf->fresh(), $summary));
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

    public function test_procurement_and_depot_manager_edit_prfs_and_pos_at_every_stage(): void
    {
        [$prf, $items] = $this->prfWithItems(1);
        $procurement = $this->user('procurement');
        $depot = $this->user('depot_manager');

        // PRF: both can edit an approved PRF; the Depot Manager's edit needs no re-approval.
        $prfPayload = fn (string $description) => [
            'material_category' => ['Consumables'], 'notes' => 'Test notes',
            'items' => [['id' => $items[0]->id, 'description' => $description, 'quantity' => 2, 'unit' => 'pcs']],
        ];
        Sanctum::actingAs($depot);
        $this->putJson("/api/procurement/prfs/{$prf->id}", $prfPayload('Depot edit'))->assertOk();
        $this->assertSame('approved', $prf->fresh()->status);
        $this->assertSame('Depot edit', $items[0]->fresh()->description);

        // PO: approved, issued and received — then edited.
        Sanctum::actingAs($this->user('admin'));
        $quote = $this->postJson("/api/procurement/prfs/{$prf->id}/quotations", [
            'supplier_id' => $this->supplier()->id, 'received_date' => '2096-12-01',
            'items' => [['prf_item_id' => $items[0]->id, 'unit_price' => 5]],
        ])->assertCreated()->json('data');
        $po = $this->createPo($prf, $quote, $items[0]);
        $this->postJson("/api/procurement/pos/{$po['id']}/submit-approval")->assertOk();
        // Each stage from its own account; the Depot Manager is the last one.
        $logistics = $this->user('material_controller');
        foreach ([[$procurement, 'pending_logistics'], [$logistics, 'pending_depot'], [$depot, 'approved']] as [$approver, $next]) {
            foreach ([$procurement, $logistics, $depot] as $other) {
                if ($other->is($approver)) continue;
                Sanctum::actingAs($other);
                $this->postJson("/api/procurement/pos/{$po['id']}/decision", ['action' => 'approve'])->assertForbidden();
            }
            Sanctum::actingAs($approver);
            $this->getJson("/api/procurement/pos/{$po['id']}")->assertOk();
            $decision = ['action' => 'approve', 'expected_stage' => PurchaseOrder::find($po['id'])->approval_status];
            $this->postJson("/api/procurement/pos/{$po['id']}/decision", $decision)->assertOk();
            $this->postJson("/api/procurement/pos/{$po['id']}/decision", $decision)->assertStatus(409);
            $this->assertSame($next, PurchaseOrder::find($po['id'])->approval_status);
        }
        $this->assertSame('issued', PurchaseOrder::find($po['id'])->status);
        Sanctum::actingAs($logistics);
        $this->putJson("/api/procurement/pos/{$po['id']}", ['comments' => 'no'])->assertForbidden();
        Sanctum::actingAs($this->user('admin'));
        PurchaseOrder::whereKey($po['id'])->update(['status' => 'received']);
        $this->approvedIgi($po, 1);
        $lineId = PurchaseOrder::find($po['id'])->items()->value('id');

        // The line keeps its IGI link, but approvals restart on the new price.
        Sanctum::actingAs($procurement);
        $this->putJson("/api/procurement/pos/{$po['id']}", ['items' => [[
            'id' => $lineId, 'prf_item_id' => $items[0]->id, 'item_description' => 'Item 1', 'qty' => 2, 'unit_price' => 7,
        ]]])->assertOk();
        $fresh = PurchaseOrder::with('approvals')->find($po['id']);
        $this->assertSame('pending_procurement', $fresh->approval_status);
        $this->assertSame('received', $fresh->status);
        $this->assertSame($lineId, $fresh->items()->value('id'));
        $this->assertEquals(7, $fresh->items()->value('unit_price'));
        $this->assertTrue(\App\Models\IgiItem::where('po_item_id', $lineId)->exists());
        $this->assertSame(0, $fresh->approvals->where('action', 'approve')->count());
        $this->assertSame(3, $fresh->approvals->where('action', 'superseded')->count());

        // A line already received in an IGI cannot be removed.
        $this->putJson("/api/procurement/pos/{$po['id']}", ['items' => [[
            'prf_item_id' => $items[0]->id, 'item_description' => 'New line', 'qty' => 2, 'unit_price' => 7,
        ]]])->assertStatus(422);

        // The Depot Manager edits the PO data, but not its status or payment.
        Sanctum::actingAs($depot);
        $this->putJson("/api/procurement/pos/{$po['id']}", ['comments' => 'Depot note'])->assertOk();
        $this->putJson("/api/procurement/pos/{$po['id']}", ['status' => 'cancelled'])->assertForbidden();

        // Approved again by the three stages, it keeps its delivery status.
        foreach ([$procurement, $logistics, $depot] as $approver) {
            Sanctum::actingAs($approver);
            $this->postJson("/api/procurement/pos/{$po['id']}/decision", ['action' => 'approve'])->assertOk();
        }
        $fresh = PurchaseOrder::find($po['id']);
        $this->assertSame('approved', $fresh->approval_status);
        $this->assertSame('received', $fresh->status);
    }

    public function test_po_and_prf_show_the_employee_record_signature_when_the_account_has_none(): void
    {
        [$prf] = $this->prfWithItems(1);
        $account = $this->user('procurement');
        $account->update(['e_signature' => 'account-signature']);
        $depot = $this->user('depot_manager');
        foreach ([[$account, 'older-hr-signature'], [$depot, 'hr-signature']] as [$user, $signature]) {
            \App\Models\Employee::forceCreate([
                'name' => $user->name, 'position' => 'Tester', 'department' => 'admin',
                'user_id' => $user->id, 'e_signature' => $signature,
            ]);
        }
        $po = PurchaseOrder::create(['prf_id' => $prf->id, 'po_number' => 'POF-T-' . Str::random(8), 'date' => '2026-12-28', 'status' => 'draft', 'created_by' => $account->id]);
        foreach (['procurement' => $account, 'depot_manager' => $depot] as $stage => $user) {
            \App\Models\PurchaseOrderApproval::create(['po_id' => $po->id, 'stage' => $stage, 'action' => 'approve', 'approver_id' => $user->id, 'acted_at' => now()]);
            \App\Models\PrfApproval::create(['prf_id' => $prf->id, 'role' => $stage, 'action' => 'approved', 'approver_id' => $user->id, 'acted_at' => now()]);
        }

        Sanctum::actingAs($this->user('admin'));
        $signatures = fn (string $url, string $key) => collect($this->getJson($url)->assertOk()->json('data.approvals'))
            ->mapWithKeys(fn ($row) => [$row[$key] => $row['approver']['e_signature']])->all();
        $expected = ['procurement' => 'account-signature', 'depot_manager' => 'hr-signature'];
        $this->assertEquals($expected, $signatures("/api/procurement/pos/{$po->id}", 'stage'));
        $this->assertEquals($expected, $signatures("/api/procurement/prfs/{$prf->id}", 'role'));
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

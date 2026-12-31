<?php

namespace Tests\Feature;

use App\Models\Notification;
use App\Models\Prf;
use App\Models\PrfApproval;
use App\Models\PrfActivity;
use App\Models\PrfItem;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class PrfApprovalWorkflowTest extends TestCase
{
    use DatabaseTransactions;

    public function test_prf_moves_through_each_approval_stage_in_order(): void
    {
        $requester = $this->user('staff');
        $materialController = $this->user('material_controller');
        $materialController->update(['e_signature' => 'data:image/png;base64,material-signature-must-not-be-used']);
        $procurement = $this->user('procurement');
        $ehsOfficer = $this->user('ehs');
        $ehs = $this->user('ehs_manager');
        $depot = $this->user('depot_manager');

        Sanctum::actingAs($requester);
        $this->postJson('/api/procurement/prfs', [
            'date' => now()->toDateString(),
            'delivery_location' => 'Kozzika', 'notes' => 'Test notes',
            'items' => [['description' => 'Missing category', 'quantity' => 1]],
        ])->assertUnprocessable()->assertJsonValidationErrors('material_category');
        $this->postJson('/api/procurement/prfs', [
            'date' => now()->toDateString(), 'material_category' => ['Consumables'], 'notes' => '  ',
            'items' => [['description' => 'Missing notes', 'quantity' => 1]],
        ])->assertUnprocessable()->assertJsonValidationErrors('notes');

        $prfId = $this->postJson('/api/procurement/prfs', [
            'date' => now()->toDateString(),
            'delivery_location' => 'Kozzika', 'notes' => 'Test notes',
            'material_category' => ['Components and Parts'],
            'items' => [[
                'description' => 'Workflow test item',
                'quantity' => 1,
                'unit' => 'pcs',
            ]],
        ])->assertCreated()->assertJsonPath('data.status', 'pending_material')->json('data.id');

        $this->assertSame(1, $this->unreadFor($materialController, $prfId));
        $this->assertSame(1, $this->unreadFor($procurement, $prfId));
        $this->assertSame(1, $this->unreadFor($ehs, $prfId));
        $this->assertSame(1, $this->unreadFor($depot, $prfId));

        Sanctum::actingAs($ehs);
        $this->postJson("/api/procurement/prfs/{$prfId}/approve")
            ->assertForbidden();
        $this->assertSame('pending_material', Prf::findOrFail($prfId)->status);

        Sanctum::actingAs($materialController);
        $this->postJson("/api/procurement/prfs/{$prfId}/approve")
            ->assertOk()->assertJsonPath('data.status', 'pending_procurement');
        $this->assertSame(0, $this->unreadFor($materialController, $prfId));
        $this->assertSame(1, $this->unreadFor($procurement, $prfId));

        $this->getJson("/api/procurement/prfs/{$prfId}")
            ->assertOk()
            ->assertJsonPath('data.approvals.0.role', 'material_controller')
            ->assertJsonPath('data.approvals.0.approver.e_signature', null);

        Sanctum::actingAs($procurement);
        $this->postJson("/api/procurement/prfs/{$prfId}/approve")
            ->assertOk()->assertJsonPath('data.status', 'pending_ehs');
        $this->assertSame(0, $this->unreadFor($procurement, $prfId));
        $this->assertSame(1, $this->unreadFor($ehs, $prfId));

        Sanctum::actingAs($ehsOfficer);
        $this->postJson("/api/procurement/prfs/{$prfId}/approve")
            ->assertForbidden();

        // A repeated click from the previous approver cannot approve the next stage.
        Sanctum::actingAs($procurement);
        $this->postJson("/api/procurement/prfs/{$prfId}/approve")
            ->assertForbidden();
        $this->assertSame(2, PrfApproval::where('prf_id', $prfId)->count());

        Sanctum::actingAs($ehs);
        $this->postJson("/api/procurement/prfs/{$prfId}/approve")
            ->assertOk()->assertJsonPath('data.status', 'pending_depot');
        $this->assertSame(0, $this->unreadFor($ehs, $prfId));
        $this->assertSame(1, $this->unreadFor($depot, $prfId));

        Sanctum::actingAs($depot);
        $this->postJson("/api/procurement/prfs/{$prfId}/approve")
            ->assertOk()->assertJsonPath('data.status', 'approved');

        $this->assertSame(0, $this->unreadFor($depot, $prfId));
        $this->assertSame(4, PrfApproval::where('prf_id', $prfId)->where('action', 'approved')->count());
        $this->assertDatabaseHas('notifications', [
            'user_id' => $requester->id,
            'type' => 'prf_approved',
        ]);

        $this->postJson("/api/procurement/prfs/{$prfId}/approve")
            ->assertStatus(422);
        $this->assertSame(4, PrfApproval::where('prf_id', $prfId)->count());
    }

    public function test_depot_manager_approval_counts_for_the_stages_before_it(): void
    {
        $requester = $this->user('staff');
        $materialController = $this->user('material_controller');
        $depot = $this->user('depot_manager');
        $depot->update(['e_signature' => 'data:image/png;base64,depot']);
        $procurement = $this->user('procurement');
        $ehs = $this->user('ehs_manager');

        Sanctum::actingAs($requester);
        $prfId = $this->postJson('/api/procurement/prfs', [
            'date' => now()->toDateString(), 'delivery_location' => 'Kozzika', 'notes' => 'Test notes', 'material_category' => ['Consumables'],
            'items' => [['description' => 'Early approval item', 'quantity' => 1, 'unit' => 'pcs']],
        ])->assertCreated()->json('data.id');

        Sanctum::actingAs($materialController);
        $this->postJson("/api/procurement/prfs/{$prfId}/approve")->assertOk();

        // Procurement and EHS have not acted yet.
        Sanctum::actingAs($depot);
        $this->postJson("/api/procurement/prfs/{$prfId}/approve", ['comment' => 'Urgent'])
            ->assertOk()->assertJsonPath('data.status', 'approved');
        $prf = Prf::with('approvals')->findOrFail($prfId);
        $this->assertNotNull($prf->prf_number);
        $by = $prf->approvals->keyBy('role');
        $this->assertCount(4, $by);
        $this->assertFalse($by['material_controller']->on_behalf);
        $this->assertTrue($by['procurement']->on_behalf);
        $this->assertTrue($by['ehs_manager']->on_behalf);
        $this->assertFalse($by['depot_manager']->on_behalf);
        $this->assertSame("Urgent\nThis request was approved by the Depot Manager before the approval of: Procurement, EHS Manager.",
            $by['depot_manager']->comment);

        // Those who were skipped are told; the one who approved is not.
        foreach ([$procurement, $ehs] as $skipped) {
            $this->assertDatabaseHas('notifications', ['user_id' => $skipped->id, 'type' => 'prf_approved_early', 'read' => false,
                'title' => "PRF approved before your review — {$prf->prf_number}"]);
        }
        foreach ([$materialController, $depot, $requester] as $other) {
            $this->assertDatabaseMissing('notifications', ['user_id' => $other->id, 'type' => 'prf_approved_early']);
        }

        // The Depot Manager's signature is on their own stage only.
        $shown = collect($this->getJson("/api/procurement/prfs/{$prfId}")->assertOk()->json('data.approvals'))->keyBy('role');
        $this->assertNull($shown['procurement']['approver']['e_signature']);
        $this->assertNull($shown['ehs_manager']['approver']['e_signature']);
        $this->assertSame('data:image/png;base64,depot', $shown['depot_manager']['approver']['e_signature']);
    }

    public function test_requester_can_edit_or_cancel_only_before_the_first_approval(): void
    {
        $requester = $this->user('staff');
        $otherUser = $this->user('staff');
        $materialController = $this->user('material_controller');

        Sanctum::actingAs($requester);
        $prfId = $this->postJson('/api/procurement/prfs', [
            'date' => now()->toDateString(),
            'delivery_location' => 'Tura workshop', 'notes' => 'Test notes',
            'material_category' => ['Safety Equipment'],
            'items' => [['description' => 'Original item', 'quantity' => 1, 'unit' => 'pcs', 'ehs_requirements' => 'SDS']],
        ])->assertCreated()->json('data.id');

        $this->putJson("/api/procurement/prfs/{$prfId}", [
            'date' => now()->toDateString(),
            'delivery_location' => 'Ganz depot', 'notes' => 'Test notes',
            'material_category' => ['Tools and Equipment'],
            'items' => [['description' => 'Updated item', 'quantity' => 2, 'unit' => 'pcs', 'ehs_requirements' => 'No EHS Required']],
        ])->assertOk()
            ->assertJsonPath('data.delivery_location', 'Ganz depot')
            ->assertJsonPath('data.items.0.description', 'Updated item')
            ->assertJsonPath('data.items.0.ehs_requirements', 'No EHS Required');

        Sanctum::actingAs($otherUser);
        $this->putJson("/api/procurement/prfs/{$prfId}", [
            'date' => now()->toDateString(),
            'delivery_location' => 'Katamya', 'notes' => 'Test notes',
            'material_category' => ['Components and Parts'],
            'items' => [['description' => 'Unauthorized edit', 'quantity' => 1]],
        ])->assertForbidden();

        Sanctum::actingAs($materialController);
        $this->postJson("/api/procurement/prfs/{$prfId}/approve")->assertOk();

        Sanctum::actingAs($requester);
        $this->putJson("/api/procurement/prfs/{$prfId}", [
            'date' => now()->toDateString(),
            'delivery_location' => 'Kozzika', 'notes' => 'Test notes',
            'material_category' => ['Components and Parts'],
            'items' => [['description' => 'Too late', 'quantity' => 1]],
        ])->assertForbidden();
        $this->postJson("/api/procurement/prfs/{$prfId}/cancel")->assertForbidden();

        $cancelId = $this->postJson('/api/procurement/prfs', [
            'date' => now()->toDateString(),
            'delivery_location' => 'Katamya', 'notes' => 'Test notes',
            'material_category' => ['Office Supply / Furniture'],
            'items' => [['description' => 'Cancel me', 'quantity' => 1, 'unit' => 'pcs']],
        ])->assertCreated()->json('data.id');

        $this->postJson("/api/procurement/prfs/{$cancelId}/cancel")
            ->assertOk()->assertJsonPath('data.status', 'cancelled');
    }

    public function test_procurement_merges_pending_requests_and_restarts_approval(): void
    {
        $create = function (string $description) {
            Sanctum::actingAs($this->user('staff'));
            return $this->postJson('/api/procurement/prfs', [
                'material_category' => ['Components and Parts'],
                'delivery_location' => 'Kozzika', 'notes' => 'Test notes',
                'items' => [['description' => $description, 'quantity' => 1]],
            ])->assertCreated()->assertJsonPath('data.prf_number', null)->json('data');
        };
        $first = $create('First item');
        $primary = $create('Primary item');
        Sanctum::actingAs($this->user('material_controller'));
        $this->postJson("/api/procurement/prfs/{$primary['id']}/approve")->assertOk()
            ->assertJsonPath('data.status', 'pending_procurement');
        Sanctum::actingAs($this->user('staff'));
        $merge = ['ids' => [$first['id'], $primary['id']], 'primary_id' => $primary['id']];
        $this->postJson('/api/procurement/prfs/merge', $merge)->assertForbidden();
        Sanctum::actingAs($this->user('procurement'));
        $this->postJson('/api/procurement/prfs/merge', $merge)->assertOk()
            ->assertJsonPath('data.requested_by', $primary['requested_by'])
            ->assertJsonPath('data.status', 'pending_material')
            ->assertJsonCount(2, 'data.items');
        $this->assertSame('cancelled', Prf::findOrFail($first['id'])->status);
        $this->assertSame('superseded', Prf::findOrFail($primary['id'])->approvals()->firstOrFail()->action);
        $this->postJson('/api/procurement/prfs/merge', $merge)->assertStatus(422);
    }

    public function test_manual_tracking_number_advances_the_next_automatic_number(): void
    {
        $requester = $this->user('staff');
        $procurement = $this->user('procurement');

        Sanctum::actingAs($requester);
        $firstId = $this->postJson('/api/procurement/prfs', [
            'date' => '2026-10-15',
            'delivery_location' => 'Kozzika', 'notes' => 'Test notes',
            'material_category' => ['Components and Parts'],
            'items' => [['description' => 'Tracked item', 'quantity' => 1]],
        ])->assertCreated()->json('data.id');

        Sanctum::actingAs($procurement);
        $this->putJson("/api/procurement/prfs/{$firstId}/tracking-no", [
            'prf_number' => '123',
        ])->assertStatus(422);
        Prf::findOrFail($firstId)->update(['status' => 'approved']);
        $this->putJson("/api/procurement/prfs/{$firstId}/tracking-no", [
            'prf_number' => '123',
        ])->assertOk()->assertJsonPath('data.prf_number', 'PRF-EG1-0123-2026');

        Sanctum::actingAs($requester);
        $nextId = $this->postJson('/api/procurement/prfs', [
            'date' => '2026-10-15',
            'delivery_location' => 'Kozzika', 'notes' => 'Test notes',
            'material_category' => ['Components and Parts'],
            'items' => [['description' => 'Next tracked item', 'quantity' => 1]],
        ])->assertCreated()->assertJsonPath('data.prf_number', null)->json('data.id');
        Prf::findOrFail($nextId)->update(['status' => 'pending_depot']);
        Sanctum::actingAs($this->user('depot_manager'));
        $this->postJson("/api/procurement/prfs/{$nextId}/approve")
            ->assertOk()->assertJsonPath('data.prf_number', 'PRF-EG1-0124-2026');
    }

    public function test_prf_uses_the_requesters_company_contact_instead_of_login_email(): void
    {
        $requester = $this->user('staff');
        $requester->update([
            'company_email' => 'employee@company.example',
            'mobile_number' => '01012345678',
        ]);

        Sanctum::actingAs($requester);
        $this->postJson('/api/procurement/prfs', [
            'date' => '2026-10-26',
            'delivery_location' => 'Kozzika', 'notes' => 'Test notes',
            'material_category' => ['Components and Parts'],
            'items' => [['description' => 'Contact test item', 'quantity' => 1]],
        ])->assertCreated()
            ->assertJsonPath('data.requester_email', 'employee@company.example')
            ->assertJsonPath('data.requester_phone', '01012345678');
    }

    public function test_procurement_can_create_a_prf_without_notification_failures_rolling_it_back(): void
    {
        $procurement = $this->user('procurement');

        Sanctum::actingAs($procurement);
        $this->postJson('/api/procurement/prfs', [
            'date' => '2096-11-03',
            'delivery_location' => 'Ganz depot', 'notes' => 'Test notes',
            'material_category' => ['Components and Parts'],
            'items' => [['description' => 'Procurement item', 'quantity' => 1, 'unit' => 'pcs']],
        ])->assertCreated()
            ->assertJsonPath('data.requested_by', $procurement->id)
            ->assertJsonPath('data.status', 'pending_material')
            // The number comes with the Depot Manager's approval.
            ->assertJsonPath('data.prf_number', null);
    }

    public function test_material_controller_can_edit_items_and_the_editor_is_audited(): void
    {
        $requester = $this->user('staff');
        $materialController = $this->user('material_controller');

        Sanctum::actingAs($requester);
        $prfId = $this->postJson('/api/procurement/prfs', [
            'date' => '2026-10-25',
            'delivery_location' => 'Kozzika', 'notes' => 'Test notes',
            'material_category' => ['Components and Parts'],
            'items' => [
                ['description' => 'Bearing', 'quantity' => 4, 'unit' => 'pcs'],
                ['description' => 'Seal', 'quantity' => 2, 'unit' => 'pcs'],
            ],
        ])->assertCreated()->json('data.id');

        Sanctum::actingAs($materialController);
        $this->putJson("/api/procurement/prfs/{$prfId}", [
            'date' => '2026-10-25',
            'delivery_location' => 'Kozzika', 'notes' => 'Test notes',
            'material_category' => ['Components and Parts'],
            'items' => [
                ['description' => 'Bearing', 'quantity' => 6, 'unit' => 'pcs'],
            ],
        ])->assertOk()
            ->assertJsonPath('data.items.0.quantity', 6)
            ->assertJsonPath('data.activities.0.actor.name', $materialController->name);

        $activity = PrfActivity::where('prf_id', $prfId)->firstOrFail();
        $this->assertSame($materialController->id, $activity->actor_id);
        $this->assertSame('Seal', $activity->changes['removed_items'][0]['description']);
        $this->assertEquals(6, $activity->changes['quantity_changes'][0]['to']);
    }

    public function test_procurement_and_depot_manager_can_edit_during_their_stages(): void
    {
        $requester = $this->user('staff');
        $procurement = $this->user('procurement');
        $depotManager = $this->user('depot_manager');
        $prf = Prf::create([
            'prf_number' => 'PRF-EG1-0101-2097',
            'requested_by' => $requester->id,
            'date' => '2097-01-01',
            'delivery_location' => 'Kozzika', 'notes' => 'Test notes',
            'material_category' => ['Components and Parts'],
            'status' => 'pending_procurement',
        ]);
        PrfItem::create([
            'prf_id' => $prf->id, 'sn' => 1, 'description' => 'Original item',
            'quantity' => 1, 'unit' => 'pcs', 'ehs_requirements' => 'No EHS Required',
        ]);

        $payload = [
            'date' => '2097-01-01',
            'delivery_location' => 'Kozzika', 'notes' => 'Test notes',
            'material_category' => ['Components and Parts'],
            'items' => [['description' => 'Procurement edit', 'quantity' => 2, 'unit' => 'pcs', 'ehs_requirements' => 'No EHS Required']],
        ];

        Sanctum::actingAs($procurement);
        $this->putJson("/api/procurement/prfs/{$prf->id}", $payload)
            ->assertOk()->assertJsonPath('data.items.0.description', 'Procurement edit');

        $prf->update(['status' => 'pending_depot']);
        $payload['items'][0]['description'] = 'Depot edit';
        Sanctum::actingAs($depotManager);
        $this->putJson("/api/procurement/prfs/{$prf->id}", $payload)
            ->assertOk()->assertJsonPath('data.items.0.description', 'Depot edit');
    }

    public function test_procurement_editing_an_approved_prf_sends_it_back_to_the_depot_manager(): void
    {
        $prf = Prf::create([
            'prf_number' => 'PRF-EG1-0103-2097',
            'requested_by' => $this->user('staff')->id,
            'date' => '2097-01-01',
            'delivery_location' => 'Kozzika', 'notes' => 'Test notes',
            'material_category' => ['Components and Parts'],
            'status' => 'approved',
        ]);
        PrfItem::create(['prf_id' => $prf->id, 'sn' => 1, 'description' => 'Bolt M6', 'quantity' => 1, 'unit' => 'pcs']);

        Sanctum::actingAs($this->user('procurement'));
        $this->putJson("/api/procurement/prfs/{$prf->id}", [
            'date' => '2097-01-01',
            'delivery_location' => 'Kozzika', 'notes' => 'Test notes',
            'material_category' => ['Components and Parts'],
            'items' => [['description' => 'Bolt M8', 'quantity' => 2, 'unit' => 'pcs']],
        ])->assertOk()->assertJsonPath('data.status', 'pending_depot');
        $this->assertDatabaseHas('prf_approvals', ['prf_id' => $prf->id, 'action' => 'superseded']);

        Sanctum::actingAs($this->user('depot_manager'));
        $this->postJson("/api/procurement/prfs/{$prf->id}/approve")->assertOk()->assertJsonPath('data.status', 'approved');
    }

    public function test_ehs_can_only_update_safety_requirements_during_ehs_stage(): void
    {
        $requester = $this->user('staff');
        $ehs = $this->user('ehs_manager');
        $prf = Prf::create([
            'prf_number' => 'PRF-EG1-0102-2097',
            'requested_by' => $requester->id,
            'date' => '2097-01-02',
            'delivery_location' => 'Kozzika', 'notes' => 'Test notes',
            'material_category' => ['Safety Equipment'],
            'status' => 'pending_ehs',
        ]);
        $item = PrfItem::create([
            'prf_id' => $prf->id, 'sn' => 1, 'description' => 'Safety item',
            'quantity' => 3, 'unit' => 'pcs', 'ehs_requirements' => 'No EHS Required',
        ]);

        Sanctum::actingAs($ehs);
        $this->putJson("/api/procurement/prfs/{$prf->id}", [
            'date' => '2097-01-02',
            'delivery_location' => 'Kozzika', 'notes' => 'Test notes',
            'material_category' => ['Safety Equipment'],
            'items' => [['description' => 'Changed illegally', 'quantity' => 99]],
        ])->assertForbidden();

        $this->patchJson("/api/procurement/prfs/{$prf->id}/ehs-requirements", [
            'items' => [['id' => $item->id, 'ehs_requirements' => 'SDS']],
        ])->assertOk()
            ->assertJsonPath('data.items.0.description', 'Safety item')
            ->assertJsonPath('data.items.0.quantity', 3)
            ->assertJsonPath('data.items.0.ehs_requirements', 'SDS')
            ->assertJsonPath('data.activities.0.actor.name', $ehs->name);
    }

    public function test_admin_can_delete_approved_prf_and_close_tracking_gap(): void
    {
        $requester = $this->user('staff');
        $admin = $this->user('admin');

        $first = Prf::create([
            'prf_number' => 'PRF-EG1-0401-2098', 'requested_by' => $requester->id,
            'date' => '2098-01-01', 'material_category' => ['Components and Parts'], 'status' => 'approved',
        ]);
        $deleted = Prf::create([
            'prf_number' => 'PRF-EG1-0402-2098', 'requested_by' => $requester->id,
            'date' => '2098-01-02', 'material_category' => ['Components and Parts'], 'status' => 'approved',
        ]);
        $later = Prf::create([
            'prf_number' => 'PRF-EG1-0403-2098', 'requested_by' => $requester->id,
            'date' => '2098-01-03', 'material_category' => ['Components and Parts'], 'status' => 'approved',
        ]);

        Sanctum::actingAs($admin);
        $this->deleteJson("/api/procurement/prfs/{$deleted->id}")
            ->assertOk();

        $this->assertSoftDeleted('prfs', ['id' => $deleted->id]);
        $this->assertSame('PRF-EG1-0402-2098', Prf::withTrashed()->findOrFail($deleted->id)->deleted_prf_number);
        $this->assertSame('PRF-EG1-0402-2098', $later->fresh()->prf_number);
        $this->assertSame('PRF-EG1-0401-2098', $first->fresh()->prf_number);
    }

    private function unreadFor(User $user, int $prfId): int
    {
        return Notification::where('user_id', $user->id)
            ->where('data->prf_id', $prfId)
            ->where('read', false)
            ->count();
    }

    private function user(string $role): User
    {
        $suffix = Str::lower(Str::random(10));

        return User::create([
            'name' => ucfirst($role) . " PRF {$suffix}",
            'email' => "prf-{$role}-{$suffix}@example.test",
            'password' => bcrypt('test-only'),
            'role' => $role,
            'department' => 'admin',
            'is_active' => true,
        ]);
    }
}

<?php

namespace Tests\Feature;

use App\Models\Employee;
use App\Models\Notification;
use App\Models\ReleaseNote;
use App\Models\ReleaseNoteReceiver;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class ReleaseNoteRequesterTest extends TestCase
{
    use DatabaseTransactions;

    public function test_requesters_see_only_their_history_while_depot_manager_can_see_all(): void
    {
        $first = $this->user('staff');
        $second = $this->user('staff');
        $manager = $this->user('depot_manager');

        Sanctum::actingAs($first);
        $firstId = $this->postJson('/api/release-notes', ['items' => [['item_name' => 'Bolt', 'qty_requested' => 2]]])
            ->assertCreated()->json('data.id');
        Sanctum::actingAs($second);
        $secondId = $this->postJson('/api/release-notes', ['items' => [['item_name' => 'Seal', 'qty_requested' => 1]]])
            ->assertCreated()->json('data.id');

        Sanctum::actingAs($first);
        $this->getJson('/api/release-notes')->assertOk()->assertJsonFragment(['id' => $firstId])
            ->assertJsonMissing(['id' => $secondId]);
        $this->getJson('/api/release-notes?mine=1')->assertOk()->assertJsonMissing(['id' => $secondId]);
        $this->getJson("/api/release-notes/{$secondId}")->assertForbidden();

        Sanctum::actingAs($manager);
        $this->getJson('/api/release-notes')->assertOk()->assertJsonFragment(['id' => $firstId])
            ->assertJsonFragment(['id' => $secondId]);
        $this->getJson('/api/release-notes?per_page=1&page=1')->assertOk()
            ->assertJsonPath('has_more', true)->assertJsonPath('data.0.id', $secondId);
        $this->getJson('/api/release-notes?per_page=1&page=2')->assertOk()
            ->assertJsonPath('data.0.id', $firstId);
        $this->getJson('/api/release-notes?mine=1')->assertOk()->assertJsonMissing(['id' => $firstId])
            ->assertJsonMissing(['id' => $secondId]);
    }

    public function test_the_requester_fills_the_job_details_which_are_optional(): void
    {
        Sanctum::actingAs($this->user('staff'));

        $bare = $this->postJson('/api/release-notes', ['items' => [['item_name' => 'O-ring', 'qty_requested' => 1]]])
            ->assertCreated()->json('data');
        $this->assertNull($bare['work_order'] ?? null);

        $note = $this->postJson('/api/release-notes', [
            'trainset_asset_name' => 'TS 07',
            'work_order' => 'WO-1234',
            'type' => 'cm',
            'plan_status' => 'over_plan',
            'over_plan_reason' => 'Unexpected leak',
            'items' => [['item_name' => 'O-ring', 'qty_requested' => 1, 'unit' => 'EA']],
        ])->assertCreated()->json('data');

        $this->assertSame('TS 07', $note['trainset_asset_name']);
        $this->assertSame('WO-1234', $note['work_order']);
        $this->assertSame('cm', $note['type']);
        $this->assertSame('over_plan', $note['plan_status']);
        $this->assertSame('Unexpected leak', $note['over_plan_reason']);
    }

    public function test_the_requester_picks_the_receiver_and_edits_until_approved(): void
    {
        $receiver = Employee::create([
            'name' => 'Mostafa Kamal Ibrahim', 'position' => 'Technician',
            'department' => 'admin', 'category' => 'White Collar',
        ]);
        $requester = $this->user('staff');
        ReleaseNoteReceiver::create(['department' => 'cm', 'employee_id' => $receiver->id, 'name' => $receiver->name, 'title' => $receiver->position]);
        ReleaseNoteReceiver::create(['department' => 'cm', 'name' => 'Visitor Name']);
        Sanctum::actingAs($requester);

        $note = $this->postJson('/api/release-notes', ['type' => 'cm', 'items' => [
            ['item_name' => 'O-ring', 'qty_requested' => 1, 'receiver_employee_id' => $receiver->id],
            ['item_name' => 'Bolt', 'qty_requested' => 2, 'receiver_name' => 'Visitor Name'],
        ]])->assertCreated()->json('data');
        $this->assertSame('Mostafa Kamal Ibrahim', $note['items'][0]['receiver_name']);
        $this->assertSame('Technician', $note['items'][0]['receiver_title']);
        $this->assertSame('Visitor Name', $note['items'][1]['receiver_name']);

        // Still pending: the requester edits, the receiver stays unless changed
        $this->putJson("/api/release-notes/{$note['id']}", ['items' => [
            ['item_name' => 'O-ring', 'qty_requested' => 4],
        ]])->assertOk()->assertJsonPath('data.items.0.receiver_name', 'Mostafa Kamal Ibrahim');

        // Statuses never move through an edit
        $this->putJson("/api/release-notes/{$note['id']}", [
            'status' => 'released', 'items' => [['item_name' => 'O-ring', 'qty_requested' => 4]],
        ])->assertForbidden();
        $this->postJson("/api/release-notes/{$note['id']}/action", ['action' => 'release'])->assertForbidden();
        $this->postJson("/api/release-notes/{$note['id']}/action", ['action' => 'approve'])->assertForbidden();

        // Once approved it is locked for the requester
        Sanctum::actingAs($this->user('material_controller'));
        $this->postJson("/api/release-notes/{$note['id']}/action", ['action' => 'approve'])
            ->assertOk()->assertJsonPath('data.status', 'approved');

        Sanctum::actingAs($requester);
        $this->putJson("/api/release-notes/{$note['id']}", ['items' => [['item_name' => 'O-ring', 'qty_requested' => 9]]])
            ->assertForbidden();
    }

    public function test_engineer_then_material_controller_then_store(): void
    {
        $controller = $this->user('material_controller');
        $controller->update(['e_signature' => 'data:image/png;base64,dGVzdA==']);
        $store = $this->user('store_staff');
        $engineer = $this->user('staff');
        Sanctum::actingAs($engineer);
        $id = $this->postJson('/api/release-notes', ['items' => [['item_name' => 'O-ring', 'qty_requested' => 1]]])
            ->assertCreated()->assertJsonPath('data.status', 'pending')->json('data.id');

        // The Material Controller is told there is a note to approve
        $this->assertTrue(Notification::where('user_id', $controller->id)->where('type', 'release_note_pending')->exists());

        // The store hears about it too, and cannot approve, only issue
        $this->assertTrue(Notification::where('user_id', $store->id)->where('type', 'release_note_new')->exists());
        Sanctum::actingAs($store);
        $this->postJson("/api/release-notes/{$id}/action", ['action' => 'approve'])->assertForbidden();

        Sanctum::actingAs($controller);
        $this->postJson("/api/release-notes/{$id}/action", ['action' => 'approve'])
            ->assertOk()->assertJsonPath('data.status', 'approved')
            ->assertJsonPath('data.inventory_specialist_name', $controller->name)
            ->assertJsonPath('data.approver.e_signature', 'data:image/png;base64,dGVzdA==');
        $this->assertTrue(Notification::where('user_id', $store->id)->where('type', 'release_note_to_issue')->exists());

        Sanctum::actingAs($store);
        $this->postJson("/api/release-notes/{$id}/action", ['action' => 'release'])
            ->assertOk()->assertJsonPath('data.status', 'released');

        $note = ReleaseNote::find($id);
        $this->assertNotNull($note->approved_at);
        $this->assertSame($store->id, $note->released_by);
        $this->assertTrue(Notification::where('user_id', $engineer->id)->where('type', 'release_note_released')->exists());

        // Released is the last step: there is no separate close
        Sanctum::actingAs($controller);
        $this->postJson("/api/release-notes/{$id}/action", ['action' => 'close'])->assertStatus(422);
    }

    public function test_admin_and_material_controller_can_issue_the_parts(): void
    {
        foreach (['admin', 'material_controller'] as $role) {
            Sanctum::actingAs($this->user('staff'));
            $id = $this->postJson('/api/release-notes', ['items' => [['item_name' => 'O-ring', 'qty_requested' => 1]]])
                ->json('data.id');

            Sanctum::actingAs($this->user($role));
            $this->postJson("/api/release-notes/{$id}/action", ['action' => 'release'])
                ->assertOk()->assertJsonPath('data.status', 'released');
        }

        // They can raise a note themselves too
        foreach (['admin', 'material_controller'] as $role) {
            Sanctum::actingAs($this->user($role));
            $this->postJson('/api/release-notes', ['items' => [['item_name' => 'Bolt', 'qty_requested' => 2]]])
                ->assertCreated()->assertJsonPath('data.status', 'pending');
        }
    }

    public function test_the_store_issues_first_when_the_material_controller_is_away(): void
    {
        Sanctum::actingAs($this->user('staff'));
        $id = $this->postJson('/api/release-notes', ['items' => [['item_name' => 'O-ring', 'qty_requested' => 1]]])
            ->json('data.id');

        Sanctum::actingAs($this->user('store_staff'));
        $this->postJson("/api/release-notes/{$id}/action", ['action' => 'release'])
            ->assertOk()->assertJsonPath('data.status', 'released')->assertJsonPath('data.approved_at', null);

        // Approved afterwards; it stays released
        Sanctum::actingAs($this->user('material_controller'));
        $this->postJson("/api/release-notes/{$id}/action", ['action' => 'approve'])
            ->assertOk()->assertJsonPath('data.status', 'released');
        $this->assertNotNull(ReleaseNote::find($id)->approved_at);

        // Issued parts cannot be rejected any more
        $this->postJson("/api/release-notes/{$id}/action", ['action' => 'reject', 'remark' => 'x'])->assertForbidden();
    }

    public function test_a_rotable_note_keeps_its_own_fields(): void
    {
        Sanctum::actingAs($this->user('staff'));
        $note = $this->postJson('/api/release-notes', [
            'kind' => 'rotable',
            'rotable_release' => 'return',
            'items' => [['item_name' => 'Traction motor', 'qty_requested' => 1, 'serial_no' => 'SN-0042']],
        ])->assertCreated()->json('data');

        $this->assertSame('rotable', $note['kind']);
        $this->assertSame('return', $note['rotable_release']);
        $this->assertSame('SN-0042', $note['items'][0]['serial_no']);

        // The store fills or corrects the serial number when it issues the unit
        Sanctum::actingAs($this->user('store_staff'));
        $this->putJson("/api/release-notes/{$note['id']}", [
            'rotable_release' => 'final',
            'items' => [['item_name' => 'Traction motor', 'qty_requested' => 1, 'qty_released' => 1, 'serial_no' => 'SN-0043']],
        ])->assertOk()->assertJsonPath('data.rotable_release', 'final')->assertJsonPath('data.items.0.serial_no', 'SN-0043');

        // A plain note stays "new"
        Sanctum::actingAs($this->user('staff'));
        $this->postJson('/api/release-notes', ['items' => [['item_name' => 'O-ring']]])
            ->assertCreated()->assertJsonPath('data.kind', 'new');
    }

    public function test_rejecting_needs_a_reason(): void
    {
        Sanctum::actingAs($this->user('staff'));
        $id = $this->postJson('/api/release-notes', ['items' => [['item_name' => 'O-ring', 'qty_requested' => 1]]])
            ->json('data.id');

        Sanctum::actingAs($this->user('admin'));
        $this->postJson("/api/release-notes/{$id}/action", ['action' => 'reject'])->assertStatus(422);
        $this->postJson("/api/release-notes/{$id}/action", ['action' => 'reject', 'remark' => 'Not in stock'])
            ->assertOk()->assertJsonPath('data.status', 'rejected')->assertJsonPath('data.store_remark', 'Not in stock');
    }

    public function test_receivers_are_limited_to_the_selected_department_and_hm_is_saved(): void
    {
        $employee = Employee::create(['name' => 'HM Receiver', 'position' => 'Technician', 'department' => 'hm', 'category' => 'White Collar']);
        ReleaseNoteReceiver::create(['department' => 'hm', 'employee_id' => $employee->id, 'name' => $employee->name, 'title' => $employee->position]);
        Sanctum::actingAs($this->user('staff'));

        $this->postJson('/api/release-notes', ['type' => 'cm', 'items' => [
            ['item_name' => 'Part', 'receiver_employee_id' => $employee->id],
        ]])->assertUnprocessable();

        $this->postJson('/api/release-notes', ['type' => 'hm', 'items' => [
            ['item_name' => 'Part', 'receiver_employee_id' => $employee->id],
        ]])->assertCreated()->assertJsonPath('data.type', 'hm')
            ->assertJsonPath('data.items.0.receiver_name', 'HM Receiver');
    }

    public function test_only_admin_can_manage_receiver_lists(): void
    {
        Sanctum::actingAs($this->user('staff'));
        $this->postJson('/api/release-note-receivers', ['department' => 'pm', 'name' => 'Manual Receiver'])->assertForbidden();

        Sanctum::actingAs($this->user('admin'));
        $id = $this->postJson('/api/release-note-receivers', [
            'department' => 'pm', 'name' => 'Manual Receiver', 'title' => 'Technician',
        ])->assertCreated()->json('data.id');

        Sanctum::actingAs($this->user('staff'));
        $this->getJson('/api/release-note-receivers')->assertOk()->assertJsonFragment(['name' => 'Manual Receiver']);
        $this->deleteJson("/api/release-note-receivers/{$id}")->assertForbidden();

        Sanctum::actingAs($this->user('admin'));
        $this->deleteJson("/api/release-note-receivers/{$id}")->assertOk();
    }

    public function test_additions_have_separate_approval_issue_and_visit_close(): void
    {
        $requester = $this->user('staff');
        $approver = $this->user('material_controller');
        $store = $this->user('store_staff');

        Sanctum::actingAs($requester);
        $id = $this->postJson('/api/release-notes', [
            'trainset_asset_name' => 'TS 12',
            'items' => [['item_name' => 'First item', 'qty_requested' => 4]],
        ])->assertCreated()->json('data.id');

        Sanctum::actingAs($approver);
        $this->postJson("/api/release-notes/{$id}/action", ['action' => 'approve'])->assertOk();
        Sanctum::actingAs($store);
        $this->postJson("/api/release-notes/{$id}/action", ['action' => 'release'])->assertOk();

        Sanctum::actingAs($requester);
        $batch = $this->postJson("/api/release-notes/{$id}/batches", [
            'items' => [['item_name' => 'Later item', 'qty_requested' => 2]],
        ])->assertCreated()->json('data.batches.0');
        $this->assertSame('pending', $batch['status']);
        $this->assertSame('released', ReleaseNote::find($id)->status);
        $this->postJson("/api/release-notes/{$id}/close")->assertUnprocessable();

        Sanctum::actingAs($store);
        $this->postJson("/api/release-notes/{$id}/batches/{$batch['id']}/action", [
            'action' => 'release', 'items' => [['id' => $batch['items'][0]['id'], 'qty_released' => 2]],
        ])->assertForbidden();

        Sanctum::actingAs($approver);
        $this->postJson("/api/release-notes/{$id}/batches/{$batch['id']}/action", ['action' => 'approve'])
            ->assertOk()->assertJsonPath('data.batches.0.status', 'approved');
        Sanctum::actingAs($store);
        $this->postJson("/api/release-notes/{$id}/batches/{$batch['id']}/action", [
            'action' => 'release', 'items' => [['id' => $batch['items'][0]['id'], 'qty_released' => 2]],
        ])->assertOk()->assertJsonPath('data.batches.0.status', 'released');

        Sanctum::actingAs($requester);
        $this->postJson("/api/release-notes/{$id}/close")->assertOk()->assertJsonPath('data.status', 'closed');
        $this->postJson("/api/release-notes/{$id}/batches", [
            'items' => [['item_name' => 'Too late', 'qty_requested' => 1]],
        ])->assertUnprocessable();
    }

    public function test_additions_wait_while_the_note_is_rejected_and_follow_the_original_lines(): void
    {
        [$requester, $approver, $store, $id] = $this->approvedNote(['One', 'Two']);
        Sanctum::actingAs($requester);
        $batch = $this->postJson("/api/release-notes/{$id}/batches", [
            'type' => 'cm', 'items' => [['item_name' => 'Added', 'qty_requested' => 2]],
        ])->assertCreated()->assertJsonPath('data.type', 'cm')->json('data.batches.0');
        $url = "/api/release-notes/{$id}/batches/{$batch['id']}/action";

        Sanctum::actingAs($approver);
        $this->postJson($url, ['action' => 'approve'])->assertOk();
        $this->assertSame(1, Notification::where('user_id', $requester->id)->where('type', 'release_note_batch_approve')->count());
        $this->assertSame(1, Notification::where('user_id', $store->id)->where('type', 'release_note_batch_approve')->count());
        $this->assertStringContainsString('approved addition 1.', Notification::where('user_id', $requester->id)
            ->where('type', 'release_note_batch_approve')->value('body'));

        $this->postJson("/api/release-notes/{$id}/action", ['action' => 'reject', 'remark' => 'Wrong train'])
            ->assertOk()->assertJsonPath('data.batches.0.status', 'pending');
        $this->postJson($url, ['action' => 'approve'])->assertUnprocessable();
        $this->postJson($url, ['action' => 'release', 'items' => [['id' => $batch['items'][0]['id'], 'qty_released' => 2]]])
            ->assertUnprocessable();

        $this->postJson("/api/release-notes/{$id}/action", ['action' => 'reopen'])->assertOk();
        Sanctum::actingAs($requester);
        $this->putJson("/api/release-notes/{$id}", ['items' => [['item_name' => 'One'], ['item_name' => 'Two'], ['item_name' => 'Three']]])
            ->assertOk();
        $this->assertSame(['One', 'Two', 'Three', 'Added'], ReleaseNote::find($id)->items()->orderBy('no')->pluck('item_name')->all());
        $this->assertSame([1, 2, 3, 4], ReleaseNote::find($id)->items()->orderBy('no')->pluck('no')->map(fn ($no) => (int) $no)->all());
    }

    public function test_the_store_may_drop_an_approved_line_but_not_change_or_add_one(): void
    {
        [, $approver, $store, $id] = $this->approvedNote(['One', 'Two', 'Three']);
        $line = fn (string $name, $qty = 1) => ['item_name' => $name, 'qty_requested' => $qty, 'qty_released' => 1];

        Sanctum::actingAs($store);
        $url = "/api/release-notes/{$id}";
        $this->putJson($url, ['items' => [$line('One'), $line('Two', 5), $line('Three')]])->assertUnprocessable();
        $this->putJson($url, ['items' => [$line('One'), $line('Two'), $line('Three'), $line('Four')]])->assertUnprocessable();
        $this->putJson($url, ['items' => [$line('Three'), $line('One')]])->assertUnprocessable();
        $this->putJson($url, ['items' => []])->assertUnprocessable();
        $this->putJson($url, ['items' => [$line('One'), $line('Three')]])->assertOk()->assertJsonCount(2, 'data.items');
        $this->postJson("{$url}/action", ['action' => 'release'])->assertOk();

        // After the issue: returned quantities only, and only by the approvers.
        $returned = ['items' => [$line('One') + ['qty_returned' => 1, 'actual_qty' => 0], $line('Three')]];
        $this->putJson($url, $returned)->assertForbidden();
        Sanctum::actingAs($approver);
        $this->putJson($url, ['items' => [$line('One')]])->assertUnprocessable();
        $this->putJson($url, $returned)->assertOk()->assertJsonPath('data.items.0.qty_returned', 1);

        $this->postJson("{$url}/close")->assertOk();
        $this->putJson($url, $returned)->assertForbidden();
        $this->deleteJson($url)->assertUnprocessable();
    }

    public function test_returns_can_be_recorded_on_an_issued_addition(): void
    {
        [$requester, $approver, $store, $id] = $this->approvedNote(['One']);
        Sanctum::actingAs($requester);
        $batch = $this->postJson("/api/release-notes/{$id}/batches", ['items' => [['item_name' => 'Added', 'qty_requested' => 3]]])
            ->assertCreated()->json('data.batches.0');
        $url = "/api/release-notes/{$id}/batches/{$batch['id']}/action";
        $item = $batch['items'][0]['id'];

        Sanctum::actingAs($approver);
        $this->postJson($url, ['action' => 'return', 'items' => [['id' => $item, 'qty_returned' => 1]]])->assertForbidden();
        $this->postJson($url, ['action' => 'approve'])->assertOk();
        Sanctum::actingAs($store);
        $this->postJson($url, ['action' => 'release', 'items' => [['id' => $item, 'qty_released' => 3]]])->assertOk();
        $this->postJson($url, ['action' => 'return', 'items' => [['id' => $item, 'qty_returned' => 1]]])->assertForbidden();

        Sanctum::actingAs($approver);
        $this->postJson($url, ['action' => 'return', 'items' => [['id' => $item, 'qty_returned' => 4]]])->assertUnprocessable();
        $this->postJson($url, ['action' => 'return', 'items' => [['id' => $item, 'qty_returned' => 1]]])->assertOk()
            ->assertJsonPath('data.batches.0.items.0.qty_returned', 1)->assertJsonPath('data.batches.0.items.0.actual_qty', 2);
        $this->postJson("/api/release-notes/{$id}/action", ['action' => 'reject', 'remark' => 'Late'])->assertUnprocessable();
    }

    /** @return array{0: User, 1: User, 2: User, 3: int} requester, approver, store keeper, note id */
    private function approvedNote(array $names): array
    {
        $people = [$this->user('staff'), $this->user('material_controller'), $this->user('store_staff')];
        Sanctum::actingAs($people[0]);
        $id = $this->postJson('/api/release-notes', [
            'items' => array_map(fn ($name) => ['item_name' => $name, 'qty_requested' => 1], $names),
        ])->assertCreated()->json('data.id');
        Sanctum::actingAs($people[1]);
        $this->postJson("/api/release-notes/{$id}/action", ['action' => 'approve'])->assertOk();

        return [...$people, $id];
    }

    private function user(string $role): User
    {
        $suffix = Str::lower(Str::random(10));

        return User::create([
            'name' => ucfirst($role) . " Release {$suffix}",
            'email' => "release-{$role}-{$suffix}@example.test",
            'password' => bcrypt('test-only'),
            'role' => $role,
            'department' => 'admin',
            'is_active' => true,
        ]);
    }
}

<?php

namespace Tests\Feature;

use App\Models\ReleaseNote;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class ReleaseNoteRequesterTest extends TestCase
{
    use DatabaseTransactions;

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

    public function test_the_requester_edits_until_the_note_is_approved(): void
    {
        $requester = $this->user('staff');
        Sanctum::actingAs($requester);
        $id = $this->postJson('/api/release-notes', ['items' => [['item_name' => 'O-ring', 'qty_requested' => 1]]])
            ->assertCreated()->json('data.id');

        // Prepared by the store: header edits keep it ready for approval
        ReleaseNote::whereKey($id)->update(['status' => 'ready_for_approval']);
        $this->putJson("/api/release-notes/{$id}", [
            'work_order' => 'WO-9', 'type' => 'pm', 'plan_status' => 'plan',
            'items' => [['item_name' => 'O-ring', 'qty_requested' => 1]],
        ])->assertOk()->assertJsonPath('data.status', 'ready_for_approval')->assertJsonPath('data.work_order', 'WO-9');

        // Changing the items sends it back to the store
        $this->putJson("/api/release-notes/{$id}", [
            'items' => [['item_name' => 'O-ring', 'qty_requested' => 3]],
        ])->assertOk()->assertJsonPath('data.status', 'pending');

        // The requester cannot approve their own note
        $this->putJson("/api/release-notes/{$id}", [
            'status' => 'released', 'items' => [['item_name' => 'O-ring', 'qty_requested' => 3]],
        ])->assertForbidden();

        // Once released it is locked
        ReleaseNote::whereKey($id)->update(['status' => 'released']);
        $this->putJson("/api/release-notes/{$id}", [
            'items' => [['item_name' => 'O-ring', 'qty_requested' => 5]],
        ])->assertForbidden();
    }

    public function test_the_approver_releases_or_rejects(): void
    {
        Sanctum::actingAs($this->user('staff'));
        $id = $this->postJson('/api/release-notes', ['items' => [['item_name' => 'O-ring', 'qty_requested' => 1]]])
            ->json('data.id');

        Sanctum::actingAs($this->user('admin'));
        $this->putJson("/api/release-notes/{$id}", ['status' => 'released'])
            ->assertOk()->assertJsonPath('data.status', 'released');
        $this->assertNotNull(ReleaseNote::find($id)->decided_at);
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

<?php

namespace Tests\Feature;

use App\Models\Prf;
use App\Models\PrfActivity;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class PrfCompletionTest extends TestCase
{
    use DatabaseTransactions;

    public function test_procurement_depot_manager_and_admin_can_complete_an_approved_prf(): void
    {
        foreach (['procurement', 'depot_manager', 'admin'] as $role) {
            $prf = $this->prf('approved');
            $user = $this->user($role);
            Sanctum::actingAs($user);

            $this->postJson("/api/procurement/prfs/{$prf->id}/complete")->assertOk()->assertJsonPath('data.status', 'completed');

            $prf->refresh();
            $this->assertSame('completed', $prf->status, $role);
            $this->assertSame($user->id, $prf->completed_by);
            $this->assertNotNull($prf->completed_at);
            $this->assertTrue(PrfActivity::where('prf_id', $prf->id)->where('action', 'completed')->exists());
        }
    }

    public function test_other_roles_cannot_complete(): void
    {
        $prf = $this->prf('approved');

        foreach (['staff', 'material_controller', 'ehs_manager', 'hr'] as $role) {
            Sanctum::actingAs($this->user($role));
            $this->postJson("/api/procurement/prfs/{$prf->id}/complete")->assertForbidden();
        }
        $this->assertSame('approved', $prf->fresh()->status);
    }

    public function test_only_an_approved_prf_can_be_completed_and_reopen_returns_it(): void
    {
        Sanctum::actingAs($this->user('procurement'));
        $pending = $this->prf('pending_depot');
        $this->postJson("/api/procurement/prfs/{$pending->id}/complete")->assertStatus(422);
        $this->assertSame('pending_depot', $pending->fresh()->status);

        $prf = $this->prf('approved');
        $this->postJson("/api/procurement/prfs/{$prf->id}/reopen")->assertStatus(422);
        $this->postJson("/api/procurement/prfs/{$prf->id}/complete")->assertOk();
        $this->postJson("/api/procurement/prfs/{$prf->id}/complete")->assertStatus(422);

        $this->postJson("/api/procurement/prfs/{$prf->id}/reopen")->assertOk()->assertJsonPath('data.status', 'approved');
        $this->assertNull($prf->fresh()->completed_at);
        $this->assertTrue(PrfActivity::where('prf_id', $prf->id)->where('action', 'reopened')->exists());
    }

    public function test_a_completed_prf_can_be_closed_and_reopened_step_by_step(): void
    {
        $user = $this->user('depot_manager');
        Sanctum::actingAs($user);
        $prf = $this->prf('approved');

        // Approved cannot jump straight to Closed
        $this->postJson("/api/procurement/prfs/{$prf->id}/close")->assertStatus(422);

        $this->postJson("/api/procurement/prfs/{$prf->id}/complete")->assertOk();
        $this->postJson("/api/procurement/prfs/{$prf->id}/close")->assertOk()->assertJsonPath('data.status', 'closed');
        $prf->refresh();
        $this->assertSame($user->id, $prf->closed_by);
        $this->assertNotNull($prf->closed_at);
        $this->assertNotNull($prf->completed_at);
        $this->assertTrue(PrfActivity::where('prf_id', $prf->id)->where('action', 'closed')->exists());

        // Reopen goes back one step: Closed -> Completed (completion kept), then -> Approved
        $this->postJson("/api/procurement/prfs/{$prf->id}/reopen")->assertOk()->assertJsonPath('data.status', 'completed');
        $prf->refresh();
        $this->assertNull($prf->closed_at);
        $this->assertNotNull($prf->completed_at);
        $this->postJson("/api/procurement/prfs/{$prf->id}/reopen")->assertOk()->assertJsonPath('data.status', 'approved');
        $this->assertNull($prf->fresh()->completed_at);
    }

    public function test_other_roles_cannot_close(): void
    {
        $prf = $this->prf('completed');
        foreach (['staff', 'material_controller', 'hr'] as $role) {
            Sanctum::actingAs($this->user($role));
            $this->postJson("/api/procurement/prfs/{$prf->id}/close")->assertForbidden();
        }
        $this->assertSame('completed', $prf->fresh()->status);
    }

    public function test_completed_prfs_show_in_the_list_filter(): void
    {
        Sanctum::actingAs($this->user('admin'));
        $prf = $this->prf('completed');

        $rows = $this->getJson('/api/procurement/prfs?status=completed')->assertOk()->json('data');
        $ids = collect($rows['data'] ?? $rows)->pluck('id');
        $this->assertContains($prf->id, $ids);
    }

    private function prf(string $status): Prf
    {
        return Prf::create([
            'prf_number' => 'PRF-EG1-2096-' . random_int(1000, 9999) . Str::upper(Str::random(3)),
            'requested_by' => $this->user('staff')->id,
            'date' => '2096-11-29',
            'material_category' => ['Components and Parts'],
            'status' => $status,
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

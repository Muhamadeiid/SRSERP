<?php

namespace Tests\Feature;

use App\Models\Prf;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class PrfRescheduleTest extends TestCase
{
    use DatabaseTransactions;

    public function test_an_approver_reschedules_and_the_requester_submits_again_on_their_own_date(): void
    {
        $requester = $this->user('staff');
        $prf = $this->prf($requester, 'pending_procurement');
        $suggested = now()->addDays(20)->toDateString();

        Sanctum::actingAs($this->user('admin'));
        $this->postJson("/api/procurement/prfs/{$prf->id}/reschedule", ['date' => $suggested, 'comment' => 'Budget opens next month'])
            ->assertOk()->assertJsonPath('data.status', 'rescheduled');

        $prf->refresh();
        $this->assertSame($suggested, $prf->reschedule_date->toDateString());
        $this->assertSame('Budget opens next month', $prf->reschedule_reason);
        $this->assertStringEndsWith('-VOID', $prf->prf_number);
        $this->assertSame('rescheduled', $prf->approvals()->latest('id')->value('action'));

        // Already rescheduled: no more approve / reschedule
        $this->postJson("/api/procurement/prfs/{$prf->id}/approve")->assertStatus(422);
        $this->postJson("/api/procurement/prfs/{$prf->id}/reschedule", ['date' => $suggested])->assertStatus(422);

        // The requester submits it again, choosing a different date
        Sanctum::actingAs($requester);
        $chosen = now()->addDays(25)->toDateString();
        $new = $this->postJson('/api/procurement/prfs', $this->payload($chosen, $prf->id))
            ->assertCreated()->json('data');
        $this->assertSame('pending_material', $new['status']);
        $this->assertSame($prf->id, Prf::find($new['id'])->rescheduled_from_id);
        $this->assertSame($chosen, Prf::find($new['id'])->date->toDateString());

        // Only once
        $this->postJson('/api/procurement/prfs', $this->payload($chosen, $prf->id))->assertStatus(422);

        $shown = $this->getJson("/api/procurement/prfs/{$prf->id}")->assertOk()->json('data');
        $this->assertSame($new['id'], $shown['resubmission']['id']);
    }

    public function test_the_suggested_date_must_be_in_the_future_and_the_stage_owner_must_act(): void
    {
        $prf = $this->prf($this->user('staff'), 'pending_depot');

        Sanctum::actingAs($this->user('admin'));
        $this->postJson("/api/procurement/prfs/{$prf->id}/reschedule", ['date' => now()->toDateString()])->assertStatus(422);
        $this->postJson("/api/procurement/prfs/{$prf->id}/reschedule", [])->assertStatus(422);

        Sanctum::actingAs($this->user('staff'));
        $this->postJson("/api/procurement/prfs/{$prf->id}/reschedule", ['date' => now()->addWeek()->toDateString()])->assertForbidden();
        $this->assertSame('pending_depot', $prf->fresh()->status);

        $approved = $this->prf($this->user('staff'), 'approved');
        Sanctum::actingAs($this->user('admin'));
        $this->postJson("/api/procurement/prfs/{$approved->id}/reschedule", ['date' => now()->addWeek()->toDateString()])->assertStatus(422);
    }

    public function test_someone_else_cannot_submit_a_rescheduled_prf_again(): void
    {
        $prf = $this->prf($this->user('staff'), 'rescheduled');

        Sanctum::actingAs($this->user('staff'));
        $this->postJson('/api/procurement/prfs', $this->payload(now()->addWeek()->toDateString(), $prf->id))->assertStatus(422);
    }

    private function payload(string $date, int $fromId): array
    {
        return [
            'date' => $date,
            'material_category' => ['Components and Parts'], 'notes' => 'Test notes',
            'items' => [['description' => 'Brake pad', 'quantity' => 2, 'unit' => 'pcs']],
            'rescheduled_from_id' => $fromId,
        ];
    }

    private function prf(User $requester, string $status): Prf
    {
        return Prf::create([
            'prf_number' => 'PRF-EG1-2097-' . random_int(1000, 9999) . Str::upper(Str::random(3)),
            'requested_by' => $requester->id,
            'date' => '2097-01-10',
            'material_category' => ['Components and Parts'],
            'status' => $status,
        ]);
    }

    private function user(string $role): User
    {
        $suffix = Str::lower(Str::random(10));

        return User::create([
            'name' => ucfirst($role) . " Reschedule {$suffix}",
            'email' => "prf-reschedule-{$role}-{$suffix}@example.test",
            'password' => bcrypt('test-only'),
            'role' => $role,
            'department' => 'admin',
            'is_active' => true,
        ]);
    }
}

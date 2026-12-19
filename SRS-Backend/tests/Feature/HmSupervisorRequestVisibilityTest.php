<?php

namespace Tests\Feature;

use App\Models\LeaveRequest;
use App\Models\Prf;
use App\Models\ReleaseNote;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class HmSupervisorRequestVisibilityTest extends TestCase
{
    use DatabaseTransactions;

    public function test_hm_supervisor_reads_hm_requests_except_hm_manager_without_approval_rights(): void
    {
        $supervisor = $this->user('hm_supervisor', 'hm');
        $hmStaff = $this->user('staff', 'hm');
        $hmManager = $this->user('manager', 'hm');
        $pmStaff = $this->user('staff', 'pm');

        $hmLeave = $this->leave($hmStaff);
        $managerLeave = $this->leave($hmManager);
        $pmLeave = $this->leave($pmStaff);
        $hmPrf = $this->prf($hmStaff);
        $managerPrf = $this->prf($hmManager);
        $pmPrf = $this->prf($pmStaff);
        $hmNote = $this->note($hmStaff);
        $managerNote = $this->note($hmManager);
        $pmNote = $this->note($pmStaff);

        Sanctum::actingAs($supervisor);
        $visibleUsers = $supervisor->visibleHmRequestUserIds();
        $this->assertContains($hmStaff->id, $visibleUsers);
        $this->assertNotContains($hmManager->id, $visibleUsers);
        $this->assertNotContains($pmStaff->id, $visibleUsers);

        $leaveIds = collect($this->getJson('/api/leave-requests')->assertOk()->json('data'))->pluck('id');
        $this->assertTrue($leaveIds->contains($hmLeave->id));
        $this->assertFalse($leaveIds->contains($managerLeave->id));
        $this->assertFalse($leaveIds->contains($pmLeave->id));
        $this->getJson("/api/leave-requests/{$hmLeave->id}")->assertOk();
        $this->getJson("/api/leave-requests/{$managerLeave->id}")->assertForbidden();
        $this->getJson("/api/leave-requests/{$pmLeave->id}")->assertForbidden();
        $this->postJson("/api/leave-requests/{$hmLeave->id}/manager-approve")->assertForbidden();

        $prfIds = collect($this->getJson('/api/procurement/prfs')->assertOk()->json('data'))->pluck('id');
        $this->assertTrue($prfIds->contains($hmPrf->id));
        $this->assertFalse($prfIds->contains($managerPrf->id));
        $this->assertFalse($prfIds->contains($pmPrf->id));
        $this->getJson("/api/procurement/prfs/{$hmPrf->id}")->assertOk();
        $this->getJson("/api/procurement/prfs/{$managerPrf->id}")->assertForbidden();
        $this->getJson("/api/procurement/prfs/{$pmPrf->id}")->assertForbidden();
        $this->postJson("/api/procurement/prfs/{$hmPrf->id}/approve")->assertForbidden();

        $noteIds = collect($this->getJson('/api/release-notes')->assertOk()->json('data'))->pluck('id');
        $this->assertTrue($noteIds->contains($hmNote->id));
        $this->assertFalse($noteIds->contains($managerNote->id));
        $this->assertFalse($noteIds->contains($pmNote->id));
        $this->getJson("/api/release-notes/{$hmNote->id}")->assertOk();
        $this->getJson("/api/release-notes/{$managerNote->id}")->assertForbidden();
        $this->getJson("/api/release-notes/{$pmNote->id}")->assertForbidden();
        $this->putJson("/api/release-notes/{$hmNote->id}", [])->assertForbidden();
        $this->postJson("/api/release-notes/{$hmNote->id}/action", ['action' => 'approve'])->assertForbidden();
    }

    private function user(string $role, string $department): User
    {
        return User::create([
            'name' => 'HM scope ' . $role,
            'email' => Str::random(12) . '@example.test',
            'password' => bcrypt('test-only'),
            'role' => $role,
            'department' => $department,
            'is_active' => true,
        ]);
    }

    private function leave(User $user): LeaveRequest
    {
        return LeaveRequest::create([
            'user_id' => $user->id,
            'employee_name' => $user->name,
            'type' => 'lrf',
            'leave_type' => 'annual',
            'status' => 'pending',
        ]);
    }

    private function prf(User $user): Prf
    {
        return Prf::create([
            'prf_number' => 'PRF-HM-' . Str::upper(Str::random(12)),
            'requested_by' => $user->id,
            'date' => now()->toDateString(),
            'status' => 'pending_material',
        ]);
    }

    private function note(User $user): ReleaseNote
    {
        return ReleaseNote::create([
            'prn_number' => 'RN-HM-' . Str::upper(Str::random(12)),
            'created_by' => $user->id,
            'requested_by_name' => $user->name,
            'status' => 'pending',
        ]);
    }
}

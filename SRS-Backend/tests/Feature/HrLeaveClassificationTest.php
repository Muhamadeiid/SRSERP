<?php

namespace Tests\Feature;

use App\Models\Employee;
use App\Models\LeaveBalance;
use App\Models\LeaveRequest;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Tests\TestCase;

class HrLeaveClassificationTest extends TestCase
{
    use DatabaseTransactions;

    protected function setUp(): void
    {
        parent::setUp();
        // Numbers follow the submission year; these tests run in the 2026 series.
        $this->travelTo('2026-09-20 10:00:00');
    }

    public function test_hr_can_change_leave_classification_while_approving(): void
    {
        $hr = User::create([
            'is_active' => true,
            'name' => 'HR Officer',
            'email' => 'hr-classification@srs.test',
            'password' => bcrypt('test-only'),
            'role' => 'hr',
            'department' => 'hr',
        ]);
        $employee = Employee::create([
            'name' => 'Test Employee',
            'position' => 'Technician',
            'department' => 'CM',
            'status' => 'on_site', 'work_location' => 'Depot',
        ]);
        LeaveBalance::create([
            'employee_id' => $employee->id,
            'annual' => 21,
            'casual' => 7,
            'sick' => 90,
            'early' => 0,
        ]);
        $leave = LeaveRequest::create([
            'tracking_no' => 'LRF-EG1-9998',
            'employee_id' => $employee->id,
            'employee_name' => $employee->name,
            'type' => 'lrf',
            'leave_type' => 'annual',
            'paid' => true,
            'start_date' => '2026-07-28',
            'end_date' => '2026-07-28',
            'days' => 1,
            'status' => 'manager_approved',
        ]);

        $this->actingAs($hr, 'sanctum')
            ->postJson("/api/leave-requests/{$leave->id}/hr-approve", [
                'leave_type' => 'early',
                'paid' => false,
                'early_from' => '08:00',
                'early_to' => '10:00',
            ])
            ->assertOk()
            ->assertJsonPath('data.status', 'hr_approved')
            ->assertJsonPath('data.leave_type', 'early')
            ->assertJsonPath('data.paid', false)
            ->assertJsonPath('data.days', '0.25');

        $this->assertDatabaseHas('leave_requests', [
            'id' => $leave->id,
            'leave_type' => 'early',
            'paid' => false,
            'days' => 0.25,
            'status' => 'hr_approved',
        ]);
    }

    public function test_hr_can_set_tracking_number_at_hr_approval_stage_for_leave_and_overtime(): void
    {
        $hr = User::create([
            'is_active' => true,
            'name' => 'Tracking HR Officer',
            'email' => 'hr-tracking@srs.test',
            'password' => bcrypt('test-only'),
            'role' => 'hr',
            'department' => 'hr',
        ]);

        $leave = LeaveRequest::create([
            'employee_name' => 'Leave Employee',
            'type' => 'lrf',
            'request_date' => '2026-10-01',
            'leave_type' => 'annual',
            'paid' => true,
            'start_date' => '2026-09-28',
            'end_date' => '2026-09-28',
            'days' => 1,
            'status' => 'manager_approved',
        ]);
        $overtime = LeaveRequest::create([
            'employee_name' => 'Overtime Employee',
            'type' => 'otr',
            'request_date' => '2026-10-01',
            'ot_date' => '2026-09-28',
            'start_time' => '17:00',
            'end_time' => '19:00',
            'hours' => 2,
            'status' => 'manager_approved',
        ]);

        $this->actingAs($hr, 'sanctum')
            ->putJson("/api/leave-requests/{$leave->id}/tracking-no", ['tracking_no' => 'LRF-EG1-014'])
            ->assertOk()
            ->assertJsonPath('data.tracking_no', 'LRF-EG1-014');

        $this->actingAs($hr, 'sanctum')
            ->putJson("/api/leave-requests/{$overtime->id}/tracking-no", ['tracking_no' => 'OTR-GZ-007'])
            ->assertOk()
            ->assertJsonPath('data.tracking_no', 'OTR-GZ-007');

        $this->assertDatabaseHas('leave_requests', [
            'id' => $leave->id,
            'tracking_no' => 'LRF-EG1-014',
        ]);
    }

    public function test_manual_tracking_number_controls_the_next_approved_request_number(): void
    {
        $hr = User::create([
            'is_active' => true,
            'name' => 'Tracking HR Officer',
            'email' => 'hr-sequence@srs.test',
            'password' => bcrypt('test-only'),
            'role' => 'hr',
            'department' => 'hr',
        ]);
        $admin = User::create([
            'is_active' => true,
            'name' => 'Depot Admin',
            'email' => 'depot-sequence@srs.test',
            'password' => bcrypt('test-only'),
            'role' => 'admin',
        ]);
        $employee = Employee::create([
            'name' => 'Sequence Employee',
            'position' => 'Technician',
            'department' => 'CM',
            'status' => 'on_site', 'work_location' => 'Depot',
        ]);
        LeaveBalance::create([
            'employee_id' => $employee->id,
            'annual' => 21,
            'casual' => 7,
            'sick' => 90,
            'early' => 0,
        ]);
        $manual = LeaveRequest::create([
            'employee_id' => $employee->id,
            'employee_name' => $employee->name,
            'type' => 'lrf',
            'leave_type' => 'annual',
            'paid' => true,
            'request_date' => '2026-10-01',
            'start_date' => '2026-10-01',
            'end_date' => '2026-10-01',
            'days' => 1,
            'status' => 'approved',
        ]);

        $this->actingAs($hr, 'sanctum')
            ->putJson("/api/leave-requests/{$manual->id}/tracking-no", ['tracking_no' => ' lrf-eg1-014 '])
            ->assertOk()
            ->assertJsonPath('data.tracking_no', 'LRF-EG1-014');

        $next = LeaveRequest::create([
            'employee_id' => $employee->id,
            'employee_name' => $employee->name,
            'type' => 'lrf',
            'leave_type' => 'annual',
            'paid' => true,
            'request_date' => '2026-10-15',
            'start_date' => '2026-10-15',
            'end_date' => '2026-10-15',
            'days' => 1,
            'status' => 'hr_approved',
        ]);

        $this->actingAs($admin, 'sanctum')
            ->postJson("/api/leave-requests/{$next->id}/approve")
            ->assertOk()
            ->assertJsonPath('data.tracking_no', 'LRF-EG1-015');
    }

    public function test_tracking_sequence_continues_beyond_three_digits(): void
    {
        $admin = User::create([
            'is_active' => true,
            'name' => 'Four Digit Sequence Admin',
            'email' => 'four-digit-sequence-admin@srs.test',
            'password' => bcrypt('test-only'),
            'role' => 'admin',
        ]);
        $employee = Employee::create([
            'name' => 'Four Digit Sequence Employee',
            'position' => 'Technician',
            'department' => 'CM',
            'status' => 'on_site', 'work_location' => 'Depot',
        ]);
        LeaveBalance::create([
            'employee_id' => $employee->id,
            'annual' => 21,
            'casual' => 7,
            'sick' => 90,
            'early' => 0,
        ]);

        foreach ([999, 1000] as $sequence) {
            LeaveRequest::create([
                'tracking_no' => 'LRF-EG1-' . $sequence,
                'employee_id' => $employee->id,
                'employee_name' => $employee->name,
                'type' => 'lrf',
                'leave_type' => 'annual',
                'paid' => true,
                'request_date' => '2026-10-' . ($sequence === 999 ? '01' : '02'),
                'start_date' => '2026-10-' . ($sequence === 999 ? '10' : '11'),
                'end_date' => '2026-10-' . ($sequence === 999 ? '10' : '11'),
                'days' => 1,
                'status' => 'approved',
            ]);
        }

        $next = LeaveRequest::create([
            'employee_id' => $employee->id,
            'employee_name' => $employee->name,
            'type' => 'lrf',
            'leave_type' => 'annual',
            'paid' => true,
            'request_date' => '2026-10-03',
            'start_date' => '2026-10-12',
            'end_date' => '2026-10-12',
            'days' => 1,
            'status' => 'hr_approved',
        ]);

        $this->actingAs($admin, 'sanctum')
            ->postJson("/api/leave-requests/{$next->id}/approve")
            ->assertOk()
            ->assertJsonPath('data.tracking_no', 'LRF-EG1-1001');
    }

    public function test_overtime_tracking_sequence_continues_beyond_three_digits(): void
    {
        $admin = User::create([
            'is_active' => true,
            'name' => 'Four Digit Overtime Admin',
            'email' => 'four-digit-overtime-admin@srs.test',
            'password' => bcrypt('test-only'),
            'role' => 'admin',
        ]);
        $employee = Employee::create([
            'name' => 'Four Digit Overtime Employee',
            'position' => 'Technician',
            'department' => 'CM',
            'status' => 'on_site', 'work_location' => 'Depot',
        ]);

        foreach ([999, 1000] as $sequence) {
            LeaveRequest::create([
                'tracking_no' => 'OTR-EG1-' . $sequence,
                'employee_id' => $employee->id,
                'employee_name' => $employee->name,
                'type' => 'otr',
                'ot_date' => '2026-10-' . ($sequence === 999 ? '01' : '02'),
                'start_time' => '17:00',
                'end_time' => '19:00',
                'hours' => 2,
                'status' => 'approved',
            ]);
        }

        $next = LeaveRequest::create([
            'employee_id' => $employee->id,
            'employee_name' => $employee->name,
            'type' => 'otr',
            'ot_date' => '2026-10-03',
            'start_time' => '17:00',
            'end_time' => '19:00',
            'hours' => 2,
            'status' => 'hr_approved',
        ]);

        $this->actingAs($admin, 'sanctum')
            ->postJson("/api/leave-requests/{$next->id}/approve")
            ->assertOk()
            ->assertJsonPath('data.tracking_no', 'OTR-EG1-1001');
    }

    public function test_tracking_sequence_uses_leave_request_date_instead_of_approval_date(): void
    {
        $admin = User::create([
            'is_active' => true,
            'name' => 'Date Sequence Admin',
            'email' => 'date-sequence-admin@srs.test',
            'password' => bcrypt('test-only'),
            'role' => 'admin',
        ]);
        $employee = Employee::create([
            'name' => 'Date Sequence Employee',
            'position' => 'Technician',
            'department' => 'CM',
            'status' => 'on_site', 'work_location' => 'Depot',
        ]);
        LeaveBalance::create([
            'employee_id' => $employee->id,
            'annual' => 21,
            'casual' => 7,
            'sick' => 90,
            'early' => 0,
        ]);
        $later = LeaveRequest::create([
            'tracking_no' => 'LRF-EG1-014',
            'employee_id' => $employee->id,
            'employee_name' => $employee->name,
            'type' => 'lrf',
            'leave_type' => 'annual',
            'paid' => true,
            'request_date' => '2026-10-10',
            'start_date' => '2026-10-20',
            'end_date' => '2026-10-20',
            'days' => 1,
            'status' => 'approved',
        ]);
        $earlier = LeaveRequest::create([
            'employee_id' => $employee->id,
            'employee_name' => $employee->name,
            'type' => 'lrf',
            'leave_type' => 'annual',
            'paid' => true,
            'request_date' => '2026-10-01',
            'start_date' => '2026-10-15',
            'end_date' => '2026-10-15',
            'days' => 1,
            'status' => 'hr_approved',
        ]);

        $this->actingAs($admin, 'sanctum')
            ->postJson("/api/leave-requests/{$earlier->id}/approve")
            ->assertOk()
            ->assertJsonPath('data.tracking_no', 'LRF-EG1-014');

        $this->assertSame('LRF-EG1-015', $later->fresh()->tracking_no);
    }

    public function test_tracking_sequence_uses_overtime_form_date_instead_of_approval_date(): void
    {
        $admin = User::create([
            'is_active' => true,
            'name' => 'Overtime Date Admin',
            'email' => 'overtime-date-admin@srs.test',
            'password' => bcrypt('test-only'),
            'role' => 'admin',
        ]);
        $employee = Employee::create([
            'name' => 'Overtime Date Employee',
            'position' => 'Technician',
            'department' => 'CM',
            'status' => 'on_site', 'work_location' => 'Depot',
        ]);
        $later = LeaveRequest::create([
            'tracking_no' => 'OTR-EG1-007',
            'employee_id' => $employee->id,
            'employee_name' => $employee->name,
            'type' => 'otr',
            'ot_date' => '2026-10-10',
            'start_time' => '17:00',
            'end_time' => '19:00',
            'hours' => 2,
            'status' => 'approved',
        ]);
        $earlier = LeaveRequest::create([
            'employee_id' => $employee->id,
            'employee_name' => $employee->name,
            'type' => 'otr',
            'ot_date' => '2026-10-01',
            'start_time' => '17:00',
            'end_time' => '19:00',
            'hours' => 2,
            'status' => 'hr_approved',
        ]);

        $this->actingAs($admin, 'sanctum')
            ->postJson("/api/leave-requests/{$earlier->id}/approve")
            ->assertOk()
            ->assertJsonPath('data.tracking_no', 'OTR-EG1-007');

        $this->assertSame('OTR-EG1-008', $later->fresh()->tracking_no);
    }

    public function test_numbers_restart_at_0001_in_2027_for_leave_and_overtime(): void
    {
        $admin = $this->yearlyAdmin();
        foreach ([['lrf', 'LRF'], ['otr', 'OTR']] as [$type, $code]) {
            $old = $this->dated($type, '2026-12-30', 'approved', "{$code}-EG1-001");
            $this->dated($type, '2026-12-31', 'approved', "{$code}-EG1-1300");

            $first = $this->dated($type, '2027-01-03', 'hr_approved');
            $second = $this->dated($type, '2027-01-04', 'hr_approved');
            $late2026 = $this->dated($type, '2026-12-31', 'hr_approved');
            $next2028 = $this->dated($type, '2028-01-02', 'hr_approved');

            foreach ([[$first, '0001'], [$second, '0002'], [$late2026, '1301'], [$next2028, '0001']] as [$leave, $number]) {
                $this->actingAs($admin, 'sanctum')->postJson("/api/leave-requests/{$leave->id}/approve")
                    ->assertOk()->assertJsonPath('data.tracking_no', "{$code}-EG1-{$number}");
            }
            $this->assertSame("{$code}-EG1-001", $old->fresh()->tracking_no);
        }
    }

    public function test_the_submission_date_decides_the_year_not_the_form_date(): void
    {
        $admin = $this->yearlyAdmin();
        foreach ([['lrf', 'LRF'], ['otr', 'OTR']] as [$type, $code]) {
            $this->dated($type, '2026-12-20', 'approved', "{$code}-EG1-1300");
            $submitted2026 = $this->dated($type, '2027-01-10', 'hr_approved', null, '2026-12-31');
            $submitted2027 = $this->dated($type, '2026-12-31', 'hr_approved', null, '2027-01-01');

            foreach ([[$submitted2026, '1301'], [$submitted2027, '0001']] as [$leave, $number]) {
                $this->actingAs($admin, 'sanctum')->postJson("/api/leave-requests/{$leave->id}/approve")
                    ->assertOk()->assertJsonPath('data.tracking_no', "{$code}-EG1-{$number}");
            }
        }
    }

    public function test_the_new_year_starts_at_midnight_in_cairo(): void
    {
        $admin = $this->yearlyAdmin();
        $before = $this->dated('lrf', '2026-12-31', 'hr_approved');
        $after = $this->dated('lrf', '2027-01-01', 'hr_approved');
        LeaveRequest::whereKey($before->id)->update(['created_at' => '2026-12-31 21:59:00']); // 23:59 in Cairo
        LeaveRequest::whereKey($after->id)->update(['created_at' => '2026-12-31 22:30:00']);  // 00:30 in Cairo

        foreach ([[$before, '001'], [$after, '0001']] as [$leave, $number]) {
            $this->actingAs($admin, 'sanctum')->postJson("/api/leave-requests/{$leave->id}/approve")
                ->assertOk()->assertJsonPath('data.tracking_no', "LRF-EG1-{$number}");
        }
    }

    public function test_cancelling_a_2026_request_does_not_move_2027_numbers(): void
    {
        $admin = $this->yearlyAdmin();
        $old = $this->dated('lrf', '2026-12-01', 'approved', 'LRF-EG1-001');
        $later = $this->dated('lrf', '2026-12-02', 'approved', 'LRF-EG1-002');
        $one = $this->dated('lrf', '2027-01-02', 'approved', 'LRF-EG1-0001');
        $two = $this->dated('lrf', '2027-01-03', 'approved', 'LRF-EG1-0002');
        $three = $this->dated('lrf', '2027-01-04', 'approved', 'LRF-EG1-0003');

        $this->actingAs($admin, 'sanctum')->postJson("/api/leave-requests/{$old->id}/cancel-approved", ['reason' => 'Approved in error'])->assertOk();
        $this->assertSame(['LRF-EG1-001', 'LRF-EG1-0001', 'LRF-EG1-0002'],
            [$later->fresh()->tracking_no, $one->fresh()->tracking_no, $two->fresh()->tracking_no]);

        $this->actingAs($admin, 'sanctum')->postJson("/api/leave-requests/{$two->id}/cancel-approved", ['reason' => 'Approved in error'])->assertOk();
        $this->assertSame(['LRF-EG1-001', 'LRF-EG1-0001', 'LRF-EG1-0002'],
            [$later->fresh()->tracking_no, $one->fresh()->tracking_no, $three->fresh()->tracking_no]);
    }

    public function test_typed_2027_number_gets_four_digits_and_is_unique_within_its_year(): void
    {
        $admin = $this->yearlyAdmin();
        $this->dated('lrf', '2026-12-02', 'approved', 'LRF-EG1-1005');
        $a = $this->dated('lrf', '2027-01-02', 'hr_approved');
        $b = $this->dated('lrf', '2027-01-03', 'hr_approved');
        $set = fn ($leave, $no) => $this->actingAs($admin, 'sanctum')
            ->putJson("/api/leave-requests/{$leave->id}/tracking-no", ['tracking_no' => $no]);

        $set($a, 'LRF-EG1-7')->assertOk()->assertJsonPath('data.tracking_no', 'LRF-EG1-0007');
        $set($b, 'LRF-EG1-007')->assertStatus(422);
        $set($b, 'LRF-EG1-1005')->assertOk();
    }

    public function test_2027_requests_already_numbered_from_the_old_series_move_to_the_new_one(): void
    {
        $this->yearlyAdmin();
        $old = $this->dated('otr', '2026-12-31', 'approved', 'OTR-EG1-1300');
        $ahead = $this->dated('otr', '2027-01-09', 'approved', 'OTR-EG1-1303', '2026-12-31');
        $second = $this->dated('otr', '2027-01-05', 'approved', 'OTR-EG1-1301');
        $first = $this->dated('otr', '2027-01-01', 'approved', 'OTR-EG1-1302');
        $giza = $this->dated('otr', '2027-01-01', 'approved', 'OTR-GZ-044');

        $migration = require database_path('migrations/2027_01_01_090000_restart_leave_and_overtime_numbers_for_2027.php');
        $migration->up();
        $migration->up();

        $this->assertSame('OTR-EG1-1303', $ahead->fresh()->tracking_no);
        $this->assertSame(['OTR-EG1-1300', 'OTR-EG1-0001', 'OTR-EG1-0002', 'OTR-GZ-0001'],
            [$old->fresh()->tracking_no, $first->fresh()->tracking_no, $second->fresh()->tracking_no, $giza->fresh()->tracking_no]);
    }

    private function yearlyAdmin(): User
    {
        LeaveRequest::query()->whereNotNull('tracking_no')->update(['tracking_no' => null]);

        return User::create(['is_active' => true, 'name' => 'Yearly Admin', 'email' => 'yearly-admin@srs.test',
            'password' => bcrypt('test-only'), 'role' => 'admin']);
    }

    private function dated(string $type, string $date, string $status, ?string $number = null, ?string $submitted = null): LeaveRequest
    {
        $leave = LeaveRequest::create(['type' => $type, 'employee_name' => 'Yearly Employee', 'status' => $status,
            'tracking_no' => $number, 'request_date' => $date] + ($type === 'otr'
                ? ['ot_date' => $date, 'start_time' => '17:00', 'end_time' => '19:00', 'hours' => 2]
                : ['leave_type' => 'annual', 'paid' => true, 'start_date' => $date, 'end_date' => $date, 'days' => 1]));
        LeaveRequest::whereKey($leave->id)->update(['created_at' => ($submitted ?? $date) . ' 09:00:00']);

        return $leave->fresh();
    }
}

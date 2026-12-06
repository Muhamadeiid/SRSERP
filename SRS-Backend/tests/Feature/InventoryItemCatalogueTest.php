<?php

namespace Tests\Feature;

use App\Models\InventoryItem;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use PhpOffice\PhpSpreadsheet\Spreadsheet;
use PhpOffice\PhpSpreadsheet\Writer\Xlsx;
use Tests\TestCase;

class InventoryItemCatalogueTest extends TestCase
{
    use DatabaseTransactions;

    public function test_material_controller_uploads_the_master_list_and_only_they_manage_it(): void
    {
        $file = $this->masterList();

        Sanctum::actingAs($this->user('staff'));
        $this->post('/api/inventory-items/import', ['file' => $file], ['Accept' => 'application/json'])->assertForbidden();
        $this->getJson('/api/inventory-items')->assertForbidden();

        Sanctum::actingAs($this->user('material_controller'));
        $this->post('/api/inventory-items/import', ['file' => $this->masterList()], ['Accept' => 'application/json'])
            ->assertOk()->assertJsonPath('created', 3)->assertJsonPath('skipped', 1);

        // Same code in both lists stays two separate items
        $this->assertSame(2, InventoryItem::where('item_code', 'SRSE-T001')->count());
        $this->assertNull(InventoryItem::where('item_code', 'SRSE-T001')->where('category', 'Spare Part')->value('hrc_part_no'));

        // Uploading again updates, never duplicates
        $this->post('/api/inventory-items/import', ['file' => $this->masterList('Disk Valve v2')], ['Accept' => 'application/json'])
            ->assertOk()->assertJsonPath('created', 0)->assertJsonPath('updated', 1);

        $this->getJson('/api/inventory-items?search=SRSE-T')->assertOk()->assertJsonCount(3, 'data');
        $this->get('/api/inventory-items/template')->assertOk();
        $this->get('/api/inventory-items/export')->assertOk();

        // A protected (encrypted) workbook gets a clear message
        $locked = UploadedFile::fake()->createWithContent('locked.xlsx', 'DS3200403This document is protected');
        $this->post('/api/inventory-items/import', ['file' => $locked], ['Accept' => 'application/json'])
            ->assertStatus(422)->assertJsonFragment(['success' => false]);
    }

    public function test_requester_picks_from_the_list_and_the_code_fills_in(): void
    {
        $item = InventoryItem::create(['category' => 'Spare Part', 'item_code' => 'SRSE-T900', 'description' => 'Zeta test gasket', 'unit' => 'EA']);

        Sanctum::actingAs($this->user('staff'));
        $this->getJson('/api/inventory-items/search?q=zeta test')->assertOk()
            ->assertJsonPath('data.0.item_code', 'SRSE-T900');

        $note = $this->postJson('/api/release-notes', ['items' => [
            ['item_name' => 'Zeta test gasket', 'qty_requested' => 2, 'unit' => 'EA', 'inventory_item_id' => $item->id],
            ['item_name' => 'Something not in the list', 'qty_requested' => 1],
        ]])->assertCreated()->json('data');

        $this->assertSame('SRSE-T900', $note['items'][0]['code']);
        $this->assertNull($note['items'][1]['code']);

        // Editing keeps the code while the name stays the same
        $edited = $this->putJson("/api/release-notes/{$note['id']}", ['items' => [
            ['item_name' => 'Zeta test gasket', 'qty_requested' => 3],
            ['item_name' => 'Renamed by hand', 'qty_requested' => 1],
        ]])->assertOk()->json('data');
        $this->assertSame('SRSE-T900', $edited['items'][0]['code']);
        $this->assertNull($edited['items'][1]['code']);
    }

    private function masterList(string $valveName = 'Disk Valve'): UploadedFile
    {
        $book = new Spreadsheet();
        $spares = $book->getActiveSheet()->setTitle('Spare Parts Master List');
        $spares->fromArray([
            ['No.', 'Site Code', 'Category', 'Item Code', 'Item Description', 'HRC Part No.', 'Supplier Part No.', 'Unit'],
            [1, 'EG1', 'Spare Part', 'SRSE-T001', 'SCB Board FR4', '-', '-', 'EA'],
            [2, 'EG1', 'Spare Part', 'SRSE-T009', $valveName, 'RMA210014AX0-1', '8.121.0.461.004.6', 'EA'],
            [3, 'EG1', 'Spare Part', '', 'Row without a code', '-', '-', 'EA'],
        ]);
        $consumables = $book->createSheet()->setTitle('Consumables Master List');
        $consumables->fromArray([
            ['No.', 'Site Code', 'Category', 'Item Code', 'Item Description', 'Unit'],
            [1, 'EG1', 'Consumable', 'SRSE-T001', 'Alcohol Ethily 70%', 'Ltr'],
        ]);
        // A tracker sheet with the same headers must be ignored
        $book->createSheet()->setTitle('Spare Parts Expiration Tracker')->fromArray([
            ['Site Code', 'Category', 'Item Code', 'Part No.', 'Item Description'],
            ['EG1', 'Spare Part', 'SRSE-T777', 'X', 'Should not import'],
        ]);

        $path = tempnam(sys_get_temp_dir(), 'inv') . '.xlsx';
        (new Xlsx($book))->save($path);

        return new UploadedFile($path, 'master.xlsx', null, null, true);
    }

    private function user(string $role): User
    {
        $suffix = Str::lower(Str::random(10));

        return User::create([
            'name' => ucfirst($role) . " Catalogue {$suffix}",
            'email' => "catalogue-{$role}-{$suffix}@example.test",
            'password' => bcrypt('test-only'),
            'role' => $role,
            'department' => 'admin',
            'is_active' => true,
        ]);
    }
}

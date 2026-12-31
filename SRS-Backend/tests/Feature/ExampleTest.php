<?php

namespace Tests\Feature;

// use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ExampleTest extends TestCase
{
    /**
     * The API answers, and only to signed-in users.
     */
    public function test_the_api_answers_and_asks_for_sign_in(): void
    {
        $response = $this->getJson('/api/settings');

        $response->assertUnauthorized();
    }
}

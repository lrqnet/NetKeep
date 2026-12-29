<?php

namespace Tests\Feature\NetKeep;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Inertia\Testing\AssertableInertia as Assert;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class DocumentationLinkTest extends TestCase
{
    use RefreshDatabase;

    /** @return array<string, array{string, string}> */
    public static function locales(): array
    {
        return [
            'English' => ['en', 'https://netkeep.dev/docs/'],
            'Portuguese' => ['pt_BR', 'https://netkeep.dev/pt-br/docs/'],
            'Spanish' => ['es', 'https://netkeep.dev/es/docs/'],
            'French' => ['fr', 'https://netkeep.dev/fr/docs/'],
        ];
    }

    #[DataProvider('locales')]
    public function test_the_documentation_link_follows_the_user_language(string $locale, string $url): void
    {
        $user = User::factory()->create(['locale' => $locale]);

        $this->actingAs($user)
            ->get(route('dashboard'))
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page->where('netkeep.docs_url', $url));
    }
}

import { furaffinityBBCodeRenderToHTML } from './furaffinity-bbcode';

describe('furaffinityBBCodeRenderToHTML', () => {
  it('renders relative and Fur Affinity links as internal', () => {
    expect(
      furaffinityBBCodeRenderToHTML(
        '[url=/view/42]relative[/url][url=https://www.furaffinity.net/view/42]profile[/url]',
      ),
    ).toBe(
      '<a href="/view/42">relative</a><a href="https://www.furaffinity.net/view/42">profile</a>',
    );
  });

  it('marks external web and mail links as external', () => {
    expect(
      furaffinityBBCodeRenderToHTML(
        '[url=https://example.com]web[/url][url=mailto:user@example.com]mail[/url]',
      ),
    ).toBe(
      '<a href="https://example.com" rel="external nofollow">web</a><a href="mailto:user@example.com" rel="external nofollow">mail</a>',
    );
  });
});

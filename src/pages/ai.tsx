import Head from 'next/head'
import Link from 'next/link'
import type { GetServerSideProps } from 'next'
import { Footer, MetaHeader, NavHeader, Section } from '@/components'
import seo from '@/config/seo'
import { withSSRObservability } from '@/lib/with-ssr-observability'
import { siteOrigin } from '@/lib/mcp/catalog'

/**
 * Public documentation of the GetMentor MCP server (/api/mcp): how to connect
 * it in Claude, ChatGPT and Alice AI, what the tools do, and how data is
 * handled. Linked from the connector directory listings as the documentation
 * and (with /privacy) privacy policy URL, so it is written in English with a
 * Russian section for Alice AI.
 */

interface AiPageProps {
  [key: string]: unknown
  serverUrl: string
}

const _getServerSideProps: GetServerSideProps<AiPageProps> = async () => {
  return { props: { serverUrl: `${siteOrigin()}/api/mcp` } }
}

export const getServerSideProps = withSSRObservability(_getServerSideProps, 'ai')

const UPDATED = 'December 4, 2026'

export default function AiAssistants({ serverUrl }: AiPageProps): JSX.Element {
  const title = 'GetMentor for AI assistants (MCP) | ' + seo.title

  return (
    <>
      <Head>
        <title>{title}</title>
        <MetaHeader
          customTitle="GetMentor for AI assistants"
          customDescription="Find IT mentors from the GetMentor community right in Claude, ChatGPT or Alice AI."
        />
      </Head>

      <NavHeader className="bg-primary-100" />

      <Section className="bg-primary-100" id="header">
        <div className="text-center py-14 lg:w-3/4 mx-auto">
          <h1>GetMentor for AI assistants</h1>
          <p className="text-lg">
            Find IT mentors from the GetMentor community right in Claude, ChatGPT or Alice AI.
          </p>
        </div>
      </Section>

      <Section className="bg-white py-12">
        <div className="prose max-w-4xl mx-auto px-4">
          <p>
            <strong>Last updated:</strong> {UPDATED} ·{' '}
            <a href="#ru" lang="ru">
              По-русски
            </a>
          </p>

          <h2 id="overview">What it does</h2>
          <p>
            GetMentor is a free, open community of IT mentors who share their experience in 1-on-1
            sessions: engineering, system design, management, career growth, interviews, data,
            design and more. The GetMentor connector lets your AI assistant search the mentor
            catalog by skills, topics, experience and price and show mentor cards right in the chat.
            Each card links to the mentor&apos;s profile and to the page on getmentor.dev where you
            leave a request for a session.
          </p>
          <p>
            The connector is <strong>read-only</strong>. It cannot contact a mentor, book a session
            or change anything on GetMentor: requests are always sent by you, on the website.
          </p>

          <h2 id="connect">How to connect</h2>
          <p>
            MCP server URL: <code>{serverUrl}</code>
            <br />
            Transport: Streamable HTTP. Authentication: none (all data is public).
          </p>
          <ul>
            <li>
              <strong>Claude</strong> — open Settings → Connectors, find GetMentor in the directory
              and click Connect. Or choose “Add custom connector” and paste the URL above.
            </li>
            <li>
              <strong>ChatGPT</strong> — find GetMentor in the app directory, or in developer mode
              create a connector with the URL above.
            </li>
            <li>
              <strong>Alice AI</strong> — open the plugin catalog and enable GetMentor, or add your
              own plugin with the URL above.
            </li>
            <li>
              <strong>Any other MCP client</strong> — add a remote (HTTP) MCP server with the URL
              above.
            </li>
          </ul>

          <h2 id="tools">Tools</h2>
          <ul>
            <li>
              <code>search_mentors</code> — search by keywords (comma-separated), topics, topic
              group, years of experience and maximum price per session in rubles. Returns up to 20
              mentor cards, best matches first, and shows them as interactive cards in hosts that
              support MCP Apps.
            </li>
            <li>
              <code>get_mentor_profile</code> — a mentor&apos;s full public profile by slug: about,
              what they can help with, skills, price, experience and the request link.
            </li>
            <li>
              <code>list_mentor_filters</code> — the topics, topic groups, experience levels and
              price levels that search accepts.
            </li>
          </ul>

          <h2 id="examples">Example prompts</h2>
          <ul>
            <li>“Find me a free mentor who can help me prepare for a Go backend interview.”</li>
            <li>“Who on GetMentor can review my system design for under 5000 rubles?”</li>
            <li>“I want to grow from senior engineer to team lead. Suggest three mentors.”</li>
            <li>“Show me the profile of the first mentor and how to request a session.”</li>
            <li>“Find a product management mentor with 10+ years of experience.”</li>
          </ul>
          <p>
            Most mentor profiles are written in Russian; assistants handle the translation for you.
          </p>

          <h2 id="privacy">Privacy</h2>
          <p>
            This section explains how the GetMentor connector handles data. It supplements the{' '}
            <Link href="/privacy">GetMentor privacy policy</Link> (in Russian), which covers the
            website itself.
          </p>
          <ul>
            <li>
              <strong>What we receive.</strong> Only what your assistant sends to the tools: search
              keywords and filters, or a mentor slug, plus technical request data (IP address of the
              assistant platform, user agent, time). We do not receive your name, email, chat
              history or account details from the AI platform, and the connector sets no cookies.
            </li>
            <li>
              <strong>How we use it.</strong> Search keywords and filters are used only to answer
              the request and are not stored. Technical request data is kept in server logs for
              security, abuse prevention and debugging. We count tool calls (tool name, number of
              results, which kinds of filters were used — never the search text) to understand how
              the connector is used.
            </li>
            <li>
              <strong>What we return.</strong> Public mentor profile information that mentors chose
              to publish on getmentor.dev: name, photo, role, company, experience, price, topics,
              skills and bio. We never return mentors&apos; email addresses, calendar links or any
              data of people who request sessions.
            </li>
            <li>
              <strong>Third parties.</strong> Logs and metrics are processed by Grafana Cloud; usage
              counts by PostHog. We do not sell data or use it for advertising. The AI platform you
              use (Anthropic, OpenAI, Yandex) processes your conversation under its own privacy
              policy.
            </li>
            <li>
              <strong>Retention.</strong> Server logs and usage counts are kept only as long as
              needed for the purposes above.
            </li>
            <li>
              <strong>Requests to mentors.</strong> When you follow a request link and submit the
              form on getmentor.dev, the website&apos;s <Link href="/privacy">privacy policy</Link>{' '}
              applies.
            </li>
            <li>
              <strong>Your rights and contact.</strong> Questions or deletion requests:{' '}
              <a href="mailto:hello@getmentor.dev">hello@getmentor.dev</a>.
            </li>
          </ul>

          <h2 id="support">Support</h2>
          <p>
            Something does not work, or a mentor card looks wrong? Write to{' '}
            <a href="mailto:hello@getmentor.dev">hello@getmentor.dev</a>. Mentors who do not want
            their profile to appear in AI assistants can hide their profile from the catalog or ask
            us to remove it.
          </p>

          <hr />

          <div lang="ru">
            <h2 id="ru">GetMentor в AI-ассистентах</h2>
            <p>
              Подключите GetMentor к Алисе AI, Claude или ChatGPT, чтобы искать менторов прямо в
              чате: по навыкам, темам, опыту и цене. Ассистент покажет карточки менторов со ссылками
              на профиль и на страницу заявки на getmentor.dev.
            </p>
            <p>
              Адрес MCP-сервера: <code>{serverUrl}</code>. Авторизация не нужна: сервер только
              читает публичный каталог менторов. Ассистент не может отправить заявку ментору —
              заявку вы оставляете сами на сайте.
            </p>
            <p>
              Сервер получает только параметры поиска (ключевые слова, фильтры) и технические данные
              запроса. Текст поиска не сохраняется; в журналах хранятся технические данные (IP-адрес
              платформы ассистента, user agent, время) для безопасности и диагностики. Подробнее — в
              разделе 14 <Link href="/privacy#mcp">Политики обработки персональных данных</Link>.
              Вопросы: <a href="mailto:hello@getmentor.dev">hello@getmentor.dev</a>.
            </p>
          </div>
        </div>
      </Section>

      <Footer />
    </>
  )
}

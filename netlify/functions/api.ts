import type { Config, Context } from '@netlify/functions';
import serverless from 'serverless-http';
import { app } from '../../server/index.js';
import { runWithCloudDatabaseContext } from '../../server/store.js';

const serverlessApp = serverless(app);

interface ServerlessResponse {
  statusCode?: number;
  headers?: Record<string, string | number | boolean>;
  multiValueHeaders?: Record<string, Array<string | number | boolean>>;
  body?: string;
  isBase64Encoded?: boolean;
}

export default async function handler(req: Request, _context: Context): Promise<Response> {
  try {
    const url = new URL(req.url);
    const headers: Record<string, string> = {};
    req.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });

    const queryStringParameters: Record<string, string> = {};
    url.searchParams.forEach((value, key) => {
      queryStringParameters[key] = value;
    });

    let body: string | undefined;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      body = await req.text();
    }

    const lambdaEvent = {
      httpMethod: req.method,
      path: url.pathname,
      rawUrl: req.url,
      rawQuery: url.search.replace(/^\?/, ''),
      headers,
      queryStringParameters,
      body,
      isBase64Encoded: false,
    };

    const result = (await runWithCloudDatabaseContext(() =>
      serverlessApp(lambdaEvent, {})
    )) as ServerlessResponse;

    const outHeaders = new Headers();
    if (result.headers) {
      for (const [k, v] of Object.entries(result.headers)) {
        if (v !== undefined && v !== null) {
          outHeaders.set(k, String(v));
        }
      }
    }
    if (result.multiValueHeaders) {
      for (const [k, vals] of Object.entries(result.multiValueHeaders)) {
        if (Array.isArray(vals)) {
          outHeaders.delete(k);
          for (const v of vals) {
            outHeaders.append(k, String(v));
          }
        }
      }
    }

    const responseBody = result.isBase64Encoded && result.body
      ? Buffer.from(result.body, 'base64')
      : (result.body ?? '');

    return new Response(responseBody, {
      status: result.statusCode ?? 200,
      headers: outHeaders,
    });
  } catch (err) {
    console.error('Netlify Function /api error:', err);
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Unexpected server error',
      }),
      {
        status: 500,
        headers: {
          'content-type': 'application/json',
          'cache-control': 'no-store',
        },
      }
    );
  }
}

export const config: Config = {
  path: '/api/*',
};

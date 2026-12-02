import type { HandlerContext, HandlerEvent } from '@netlify/functions';
import serverless from 'serverless-http';
import { connectLambda } from '@netlify/blobs';
import { app } from '../../server/index.js';
import { runWithCloudDatabaseContext } from '../../server/store.js';

const serverlessApp = serverless(app);

export const handler = async (event: HandlerEvent, context: HandlerContext) => {
  // Bind Lambda event context so @netlify/blobs works in Lambda compatibility mode
  connectLambda(event as unknown as Parameters<typeof connectLambda>[0]);

  // Ensure /api/* routes always match regardless of how Netlify invokes the redirect
  if (event.path && event.path.startsWith('/.netlify/functions/api')) {
    const rest = event.path.slice('/.netlify/functions/api'.length);
    event.path = rest.startsWith('/api')
      ? rest
      : `/api${rest.startsWith('/') ? rest : `/${rest}`}`;
  }

  // Run each request inside an isolated, strongly-consistent Netlify Blobs context
  return await runWithCloudDatabaseContext(() => serverlessApp(event, context));
};

import { withPayload } from '@payloadcms/next/withPayload'
export default withPayload({
  devIndicators: false,
  expireTime: 60,
  // Keep the self-hosted origin in req.url when rewriting to the private route.
  skipMiddlewareUrlNormalize: true,
  experimental: { staleTimes: { dynamic: 0, static: 0 } },
})

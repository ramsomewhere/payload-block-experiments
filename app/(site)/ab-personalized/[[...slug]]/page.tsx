import { headers } from 'next/headers'
import {
  SitePage,
  siteMetadata,
  siteSlug,
  type SiteParams,
  type SiteSearch,
} from '../../../../example/site-page'

export const dynamic = 'force-dynamic'

export function generateMetadata({ params }: { params: SiteParams }) {
  return siteMetadata(params)
}

export default async function Page({
  params,
  searchParams,
}: {
  params: SiteParams
  searchParams: SiteSearch
}) {
  const q = await searchParams
  const preview = q.preview === '1' ? {
    experiment: typeof q.experiment === 'string' ? q.experiment : undefined,
    variant: typeof q.variant === 'string' ? q.variant : undefined,
  } : undefined
  return <SitePage slug={await siteSlug(params)} request={{ headers: await headers(), preview }} />
}

import { SitePage, siteMetadata, siteSlug, type SiteParams } from '../../../example/site-page'

export const dynamic = 'error'
export const dynamicParams = true
export const revalidate = 60

export function generateStaticParams() {
  return []
}

export function generateMetadata({ params }: { params: SiteParams }) {
  return siteMetadata(params)
}

export default async function Page({ params }: { params: SiteParams }) {
  return <SitePage slug={await siteSlug(params)} />
}

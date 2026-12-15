import { NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { normalizeJoinCode } from '@/lib/invitations'

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url)
  const code = searchParams.get('code')
  const invite = normalizeJoinCode(searchParams.get('invite'))
  const isNative = searchParams.get('native') === '1'
  const destination = new URL('/login', origin)
  if (invite) destination.searchParams.set('invite', invite)

  if (isNative) {
    const nativeCallback = process.env.NEXT_PUBLIC_NATIVE_OAUTH_REDIRECT_URL?.trim()
    const nativeDestination = new URL(nativeCallback || 'onpraise://auth-callback')
    if (code) nativeDestination.searchParams.set('code', code)
    if (invite) nativeDestination.searchParams.set('invite', invite)
    const authError = searchParams.get('error_description') || searchParams.get('error')
    if (authError) nativeDestination.searchParams.set('error_description', authError)
    return NextResponse.redirect(nativeDestination)
  }

  if (code) {
    const supabase = await createClient()
    const { error } = await supabase.auth.exchangeCodeForSession(code)

    if (!error) {
      return NextResponse.redirect(destination)
    }
  }

  destination.searchParams.set('auth_error', '1')
  return NextResponse.redirect(destination)
}
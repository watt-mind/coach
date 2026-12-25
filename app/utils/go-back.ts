/** Returns to the page before this one, or to `fallback` when this one was opened directly. */
export const goBackOr = (fallback: string) => {
  if (window.history.state?.back) useRouter().back()
  else return navigateTo(fallback, { replace: true })
}

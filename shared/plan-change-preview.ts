/** What `change-plan-preview` answers: the charge of a plan change that is due at once. */
export type PlanChangePreview = {
  /** In major units. */
  amount: number
  currency: string
  /** Pass it to `change-plan`, so that the change is calculated for the same moment. */
  prorationDate: number
  /** The price the change starts from. Pass it to `change-plan` too. */
  currentPriceId: string
}

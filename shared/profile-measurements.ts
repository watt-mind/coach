// Allow a wide physical range while catching unit mistakes. Storage rounds to 0.01 kg and 1 cm.
export function validProfileWeight(value: number, pounds: boolean) {
  const kg = pounds ? value * 0.45359237 : value
  return kg >= 0.01 && kg <= 700
}
export function validProfileHeight(cm: number) {
  return cm >= 1 && cm <= 300
}

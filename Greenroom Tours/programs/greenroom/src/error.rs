use anchor_lang::prelude::*;

#[error_code]
pub enum EscrowError {
    #[msg("This signer is not authorized.")]
    Unauthorized,
    #[msg("The action is not permitted in this state.")]
    State,
    #[msg("The action is outside its permitted window.")]
    Time,
    #[msg("The proposal terms are invalid.")]
    Terms,
    #[msg("The matching band and venue have an active cooldown.")]
    Cooldown,
    #[msg("Ticket quantity exceeds a limit or is zero.")]
    Quantity,
    #[msg("Ticket index does not identify a purchased ticket.")]
    TicketIndex,
    #[msg("This ticket was already scanned.")]
    DuplicateScan,
    #[msg("This purchase was already refunded.")]
    DuplicateRefund,
    #[msg("Escrow still holds an outstanding liability.")]
    Outstanding,
    #[msg("The account does not match the recorded relationship.")]
    Account,
    #[msg("Arithmetic overflow.")]
    Math,
    #[msg("A text field is empty or longer than allowed.")]
    TextLength,
    #[msg("Dates are inconsistent.")]
    InvalidDates,
    #[msg("Tour id must equal the band’s next sequential tour number.")]
    WrongTourId,
    #[msg("Capacity must be greater than zero.")]
    InvalidCapacity,
    #[msg("This show has no remaining scan budget.")]
    ScanBudget,
}
